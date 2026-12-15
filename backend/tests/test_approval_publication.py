"""Recovery invariants on disposable run files, including publication boundaries."""
import errno
import json
import os

import pytest

from app import approval, event_store
from tests.test_approval_durability import (
    _abandon, _confirm, _log_path, _open_attempt_with_event,
    _open_attempt_without_event, _record_path,
)


def test_foreign_record_cannot_supply_restart_or_attempt_identity(tmp_runs, monkeypatch):
    target, other = "target", "other"
    monkeypatch.setattr(approval, "_boot_id", lambda: "old-boot")
    for run in (target, other):
        _open_attempt_with_event(tmp_runs, monkeypatch, run)
    foreign = json.loads(_record_path(tmp_runs, other).read_bytes())
    foreign["created"] = "foreign-creation"
    raw = json.dumps(foreign).encode()
    path = _record_path(tmp_runs, target)
    path.write_bytes(raw)
    monkeypatch.setattr(approval, "_boot_id", lambda: "current-boot")
    before = {p.name: p.read_bytes() for p in tmp_runs.iterdir()}
    with pytest.raises(approval.ApprovalRecoveryRefusedError):
        _confirm(tmp_runs, target, evidence="restart_observed")
    assert before == {p.name: p.read_bytes() for p in tmp_runs.iterdir()}
    resolved = _confirm(tmp_runs, target, evidence="independent_copy")
    assert resolved["op"] != foreign["op"]
    assert resolved["created"] != foreign["created"]
    assert resolved["boot_id"] is None
    assert resolved["resolution"]["boot_id_at_attempt"] is None
    assert resolved["resolution"]["binding"] == "operator_hash"
    assert (tmp_runs / resolved["resolution"]["quarantined_as"]).read_bytes() == raw
    assert approval.inspect_approval(target)["basis"] == "operator_attested"


@pytest.mark.parametrize("action", ["confirm", "abandon"])
@pytest.mark.parametrize("size", [8191, 8192, 8193])
def test_recovery_publication_round_trip(tmp_runs, monkeypatch, action, size):
    setup, recover = ((_open_attempt_with_event, _confirm) if action == "confirm"
                      else (_open_attempt_without_event, _abandon))
    # Equal-length run names, fixed clock, byte-identical shape of hashes and op IDs.
    monkeypatch.setattr(approval, "_utc_timestamp", lambda: "2026-01-01T00:00:00Z")
    monkeypatch.setattr(approval, "_boot_id", lambda: "boot")
    for run in ("probe", "trial"):
        setup(tmp_runs, monkeypatch, run)
    recover(tmp_runs, "probe")
    delta = size - len(_record_path(tmp_runs, "probe").read_bytes())
    path = _record_path(tmp_runs, "trial")
    previous = json.loads(path.read_bytes())
    previous["created"] += "z" * delta
    raw = json.dumps(previous, separators=(",", ":")).encode()
    assert len(raw) <= 8192
    path.write_bytes(raw)
    before = {p.name: p.read_bytes() for p in tmp_runs.iterdir()}
    if size > 8192:
        with pytest.raises(approval.ApprovalRecoveryRefusedError, match="record_too_large"):
            recover(tmp_runs, "trial")
        assert before == {p.name: p.read_bytes() for p in tmp_runs.iterdir()}
    else:
        result = recover(tmp_runs, "trial")
        assert len(path.read_bytes()) == size
        assert json.loads(path.read_bytes()) == result
        assert approval.inspect_approval("trial")["record_state"] == result["state"]


@pytest.mark.parametrize("kind", ["directory", "regular", "read_error"])
def test_reader_releases_descriptor(tmp_runs, monkeypatch, kind):
    run = "fd"
    path = _record_path(tmp_runs, run)
    if kind == "directory":
        path.mkdir()
    else:
        path.write_bytes(b"fixture")
    log = event_store.LockedRunLog(-1, _log_path(tmp_runs, run), run, False)
    real_open, real_read = os.open, os.read
    acquired = []

    def track(*args):
        fd = real_open(*args)
        acquired.append(fd)
        return fd

    def read(fd, count):
        if kind == "read_error":
            raise OSError(errno.EIO, "injected")
        return real_read(fd, count)

    with monkeypatch.context() as m:
        m.setattr(os, "open", track)
        m.setattr(os, "read", read)
        outcome = log.read_approval_record()
    fd, = acquired
    with pytest.raises(OSError) as error:
        os.fstat(fd)
    assert error.value.errno == errno.EBADF
    assert outcome == (("present", b"fixture") if kind == "regular" else ("unreadable", None))


@pytest.mark.parametrize("occupied", [True, False], ids=["occupied", "acquired"])
def test_prepublication_cleanup_requires_exclusive_creation(tmp_runs, monkeypatch, occupied):
    run = "cleanup"
    path = _record_path(tmp_runs, run)
    path.write_bytes(b"previous")
    monkeypatch.setattr(event_store.secrets, "token_hex", lambda size: "fixed")
    temp = path.with_name(f"{path.name}.tmp-{os.getpid()}-fixed")
    if occupied:
        temp.write_bytes(b"other owner")
    unlink = os.unlink
    cleanup = []

    def guarded_unlink(target):
        cleanup.append(target)
        # Preserve the collision fixture even when running against a broken writer.
        if target == temp and not occupied:
            unlink(target)

    def fail_sync(fd):
        raise OSError(errno.EIO, "injected pre-rename failure")

    log = event_store.LockedRunLog(-1, _log_path(tmp_runs, run), run, False)
    with monkeypatch.context() as m:
        m.setattr(os, "unlink", guarded_unlink)
        m.setattr(os, "fsync", fail_sync)
        with pytest.raises(event_store.EventPersistenceError) as error:
            log.replace_approval_record(b"next")
    assert error.value.outcome == "definitely_not_committed"
    assert error.value.cause.errno == (errno.EEXIST if occupied else errno.EIO)
    assert path.read_bytes() == b"previous"
    if occupied:
        assert cleanup == []
        assert temp.read_bytes() == b"other owner"
    else:
        assert cleanup == [temp]
        assert not temp.exists()

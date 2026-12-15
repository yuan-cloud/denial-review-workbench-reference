"""Approval durability, operation identity, outcomes and recovery.

An approval attempt is recorded before its event is appended and is
closed only by the writer's own proof that nothing was appended (not_committed) or by an
operator (confirm: attest to the approved event; abandon: verify its absence). An attempt that is
neither stays OPEN and refuses every approval request, whatever the key or body. Every
surface (POST outcome, GET, replay, approval-status, header) is derived from one classifier.

FAULT MODEL (read this before trusting any result here)
-------------------------------------------------------
* Storage faults are SIMULATED at Python call boundaries: os.fsync, os.write,
  LockedRunLog.append_events and LockedRunLog.replace_approval_record, usually for one
  file descriptor (the run log) so that the protocol is hit at one chosen step.
  Nothing here observes a physical disk, the kernel's behavior after a failed
  writeback, power loss, a lying device, or a network filesystem.
* Crashes are REAL: a child process is killed with SIGKILL at a chosen protocol step
  and the parent then runs the real code against the real files it left behind. That
  covers process death only, not an operating-system crash.
* The shadow-model test checks the implementation against a small independent model of
  the specified state machine; agreement shows consistency with the specification, not
  that the specification is physically sufficient.
Where the original code answered one of these cases with a false confirmation, the
test says so in its docstring.
"""

import hashlib
import json
import multiprocessing
import os
import random
import signal
import stat
import subprocess
import sys
from copy import deepcopy
from pathlib import Path

import pytest

from app import event_store
from app.approval import (
    ApprovalAlreadyCommittedError,
    ApprovalAuditConflictError,
    ApprovalEscalatedError,
    ApprovalRecoveryRefusedError,
    ApprovalUnresolvedError,
    IdempotencyConflictError,
    _request_identity,
    abandon_unresolved_attempt,
    approval_status,
    commit_approval,
    confirm_unresolved_approval,
    inspect_approval,
    read_run_projection,
)
from app.event_store import EventPersistenceError, append_event, read_events, run_exists

BACKEND = Path(__file__).resolve().parent.parent
REPO_ROOT = BACKEND.parent
MOCK_RUN_PATH = REPO_ROOT / "data" / "cases" / "case-002" / "mock_run.json"
LEGACY_FIXTURE = BACKEND / "tests" / "fixtures" / "legacy_approved" / "run-legacy.jsonl"


def _pending_events(run_id: str) -> list[dict]:
    events = deepcopy(json.loads(MOCK_RUN_PATH.read_text(encoding="utf-8"))["events"])
    events[0]["payload"]["run_id"] = run_id
    return events


def _persist_pending(run_id: str) -> None:
    for event in _pending_events(run_id):
        append_event(run_id, event["type"], event["payload"], timestamp=event["timestamp"])


def _log_path(tmp_runs: Path, run_id: str) -> Path:
    return tmp_runs / f"{run_id}.jsonl"


def _record_path(tmp_runs: Path, run_id: str) -> Path:
    return tmp_runs / f"{run_id}.approval"


def _is_log_fd(fd: int, path: Path) -> bool:
    try:
        info = os.fstat(fd)
        return stat.S_ISREG(info.st_mode) and info.st_ino == path.stat().st_ino
    except OSError:
        return False


def _commit(run_id, key="key-1", draft="Reviewed text.", by="reviewer-1", **extra):
    return commit_approval(
        run_id, draft_text=draft, approved_by=by, idempotency_key=key, **extra
    )


def _approved_count(run_id: str) -> int:
    return [event["type"] for event in read_events(run_id)].count("approved")


def _last_line_sha(tmp_runs: Path, run_id: str) -> str:
    """Hash of the last raw log line, computed without any application code."""
    lines = [l for l in _log_path(tmp_runs, run_id).read_bytes().split(b"\n") if l.strip()]
    return hashlib.sha256(lines[-1]).hexdigest()


def _record_sha(tmp_runs: Path, run_id: str) -> str:
    path = _record_path(tmp_runs, run_id)
    return hashlib.sha256(path.read_bytes()).hexdigest() if path.exists() else "absent"


def _record(tmp_runs: Path, run_id: str) -> dict:
    return json.loads(_record_path(tmp_runs, run_id).read_bytes())


def _confirm(tmp_runs: Path, run_id: str, **overrides):
    """An honest operator: hash taken from the raw log, evidence stated."""
    args = {"line_sha256": _last_line_sha(tmp_runs, run_id), "evidence": "independent_copy", "note": "verified"}
    args.update(overrides)
    return confirm_unresolved_approval(run_id, **args)


def _abandon(tmp_runs: Path, run_id: str, **overrides):
    args = {"record_sha256": _record_sha(tmp_runs, run_id), "evidence": "other", "note": "verified"}
    args.update(overrides)
    return abandon_unresolved_attempt(run_id, **args)


def _open_attempt_with_event(tmp_runs, monkeypatch, run_id):
    """Approved event written and synced, completion record fails: open attempt, event present."""
    _persist_pending(run_id)
    real = _fail_nth_record_replace(monkeypatch, 2, "unknown")
    with pytest.raises(ApprovalUnresolvedError):
        _commit(run_id)
    monkeypatch.setattr(event_store.LockedRunLog, "replace_approval_record", real)


def _open_attempt_without_event(tmp_runs, monkeypatch, run_id) -> bytes:
    """Log fsync fails (event readable), then the dirty pages are lost: open attempt, no event."""
    _persist_pending(run_id)
    log = _log_path(tmp_runs, run_id)
    before = log.read_bytes()
    real = _fail_log_fsync(monkeypatch, log)
    with pytest.raises(ApprovalUnresolvedError):
        _commit(run_id)
    monkeypatch.setattr(event_store.os, "fsync", real)
    log.write_bytes(before)
    return before


def _fail_log_fsync(monkeypatch, path: Path):
    real = event_store.os.fsync

    def fsync(fd):
        if _is_log_fd(fd, path):
            raise OSError("injected log fsync failure (simulated)")
        return real(fd)

    monkeypatch.setattr(event_store.os, "fsync", fsync)
    return real


def _fail_nth_record_replace(monkeypatch, nth: int, outcome: str):
    real = event_store.LockedRunLog.replace_approval_record
    calls = {"n": 0}

    def replace(self, data):
        calls["n"] += 1
        if calls["n"] == nth:
            raise EventPersistenceError(outcome, OSError("injected record failure (simulated)"))
        return real(self, data)

    monkeypatch.setattr(event_store.LockedRunLog, "replace_approval_record", replace)
    return real


# ---------------------------------------------------------------------------
# 1. Intent is durable before the risky step (ordering witness)
# ---------------------------------------------------------------------------
class TestProtocolOrdering:
    def test_intent_is_published_and_synced_before_any_log_byte_is_written(
        self, tmp_runs, monkeypatch
    ):
        run_id = "run-order"
        _persist_pending(run_id)
        log = _log_path(tmp_runs, run_id)
        trace: list[str] = []
        real_write, real_fsync, real_rename = (
            event_store.os.write,
            event_store.os.fsync,
            event_store.os.rename,
        )

        def kind(fd):
            if _is_log_fd(fd, log):
                return "log"
            return "dir" if stat.S_ISDIR(os.fstat(fd).st_mode) else "record-temp"

        def write(fd, data):
            trace.append(f"write:{kind(fd)}")
            return real_write(fd, data)

        def fsync(fd):
            trace.append(f"fsync:{kind(fd)}")
            return real_fsync(fd)

        def rename(src, dst):
            trace.append(f"rename:{Path(dst).suffix}")
            return real_rename(src, dst)

        monkeypatch.setattr(event_store.os, "write", write)
        monkeypatch.setattr(event_store.os, "fsync", fsync)
        monkeypatch.setattr(event_store.os, "rename", rename)
        result = _commit(run_id)
        assert result.replayed is False and result.durability == "confirmed"

        first_rename = trace.index("rename:.approval")
        first_log_write = trace.index("write:log")
        log_fsync = trace.index("fsync:log")
        second_rename = trace.index("rename:.approval", first_rename + 1)
        assert trace.index("write:record-temp") < trace.index("fsync:record-temp") < first_rename
        assert "fsync:dir" in trace[first_rename:first_log_write]  # intent entry synced
        assert first_rename < first_log_write < log_fsync < second_rename
        record = json.loads(_record_path(tmp_runs, run_id).read_text())
        assert record["state"] == "committed"
        assert approval_status(run_id)["approval"] == "committed"

    def test_record_and_log_formats_do_not_change_replay(self, tmp_runs):
        run_id = "run-grammar"
        _persist_pending(run_id)
        _commit(run_id)
        assert [e["type"] for e in read_events(run_id)][-2:] == ["approval_requested", "approved"]
        assert run_exists(run_id)
        assert not any(p.suffix == ".jsonl" for p in tmp_runs.iterdir() if "approval" in p.name)
        payload = read_events(run_id)[-1]["payload"]
        assert set(payload) == {"final_recommendation", "idempotency", "approved_by"}


# ---------------------------------------------------------------------------
# 2. False durability confirmation after a failed sync
# ---------------------------------------------------------------------------
class TestFailedSyncIsNeverConfirmed:
    def _unresolved_run(self, tmp_runs, monkeypatch, run_id="run-failed-sync"):
        _persist_pending(run_id)
        real = _fail_log_fsync(monkeypatch, _log_path(tmp_runs, run_id))
        with pytest.raises(ApprovalUnresolvedError) as raised:
            _commit(run_id, key="key-1")
        assert raised.value.reason == "sync_failed_after_write"
        monkeypatch.setattr(event_store.os, "fsync", real)
        return run_id

    def test_same_key_retry_does_not_reconfirm_and_does_not_sync(
        self, tmp_runs, monkeypatch
    ):
        """Original: replayed 200 after a fresh fsync succeeded (false confirmation)."""
        run_id = self._unresolved_run(tmp_runs, monkeypatch)
        log = _log_path(tmp_runs, run_id)
        syncs = []
        real = event_store.os.fsync

        def count(fd):
            if _is_log_fd(fd, log):
                syncs.append(fd)
            return real(fd)

        monkeypatch.setattr(event_store.os, "fsync", count)
        before = log.read_bytes()
        with pytest.raises(ApprovalUnresolvedError) as raised:
            _commit(run_id, key="key-1")
        assert raised.value.reason == "approval_unconfirmed"
        assert syncs == [] and log.read_bytes() == before and _approved_count(run_id) == 1

    def test_different_key_is_unresolved_not_already_approved(self, tmp_runs, monkeypatch):
        """Original: 409 'already approved' without any sync attempt."""
        run_id = self._unresolved_run(tmp_runs, monkeypatch)
        with pytest.raises(ApprovalUnresolvedError):
            _commit(run_id, key="other-key")

    def test_changed_request_is_unresolved_not_a_key_conflict(self, tmp_runs, monkeypatch):
        """Original: IdempotencyConflictError (409) without any sync attempt."""
        run_id = self._unresolved_run(tmp_runs, monkeypatch)
        with pytest.raises(ApprovalUnresolvedError):
            _commit(run_id, key="key-1", draft="A different draft.")

    def test_a_new_process_after_restart_still_sees_it_unresolved(self, tmp_runs, monkeypatch):
        run_id = self._unresolved_run(tmp_runs, monkeypatch)
        ctx = multiprocessing.get_context("spawn")
        queue = ctx.Queue()
        child = ctx.Process(
            target=_fresh_process_commit, args=(str(tmp_runs.parent), run_id, "key-1", queue)
        )
        child.start()
        child.join(30)
        assert child.exitcode == 0
        assert queue.get(timeout=5) == ("unresolved", "approval_unconfirmed")

    def test_status_reports_unresolved_and_key_match(self, tmp_runs, monkeypatch):
        run_id = self._unresolved_run(tmp_runs, monkeypatch)
        status = approval_status(run_id, "key-1")
        assert (status["approval"], status["reason"], status["key_matches"]) == (
            "unresolved",
            "approval_unconfirmed",
            True,
        )
        assert approval_status(run_id, "other")["key_matches"] is False
        assert approval_status(run_id)["key_matches"] is None


def _fresh_process_commit(data_dir, run_id, key, queue):
    event_store.DATA_DIR = Path(data_dir)
    try:
        _commit(run_id, key=key)
        queue.put(("committed", None))
    except ApprovalUnresolvedError as exc:
        queue.put(("unresolved", exc.reason))
    except Exception as exc:  # pragma: no cover - reported to the parent
        queue.put((type(exc).__name__, str(exc)))


# ---------------------------------------------------------------------------
# 3. Crash and restart (real SIGKILL of a child at a chosen protocol point)
# ---------------------------------------------------------------------------
def _crash_worker(data_dir, run_id, key, point):
    event_store.DATA_DIR = Path(data_dir)
    log = event_store.DATA_DIR / "runs" / f"{run_id}.jsonl"
    real_write = event_store.os.write
    real_replace = event_store.LockedRunLog.replace_approval_record
    calls = {"n": 0}

    def die():
        os.kill(os.getpid(), signal.SIGKILL)

    if point == "before_append":

        def write(fd, data):
            if _is_log_fd(fd, log):
                die()
            return real_write(fd, data)

        event_store.os.write = write
    else:

        def replace(self, data):
            calls["n"] += 1
            if calls["n"] == 2 and point == "before_completion":
                die()
            real_replace(self, data)
            if calls["n"] == 2 and point == "after_completion":
                die()

        event_store.LockedRunLog.replace_approval_record = replace
    _commit(run_id, key=key)


def _run_crash(tmp_runs, run_id, point):
    ctx = multiprocessing.get_context("spawn")
    child = ctx.Process(target=_crash_worker, args=(str(tmp_runs.parent), run_id, "key-1", point))
    child.start()
    child.join(30)
    assert child.exitcode == -signal.SIGKILL


class TestCrashRecovery:
    def test_crash_after_intent_before_any_log_write_leaves_an_open_attempt(self, tmp_runs):
        """An open attempt blocks a new key until operator resolution."""
        run_id = "run-crash-1"
        _persist_pending(run_id)
        _run_crash(tmp_runs, run_id, "before_append")
        assert _approved_count(run_id) == 0
        assert _record(tmp_runs, run_id)["state"] == "intent"
        status = approval_status(run_id)
        assert (status["approval"], status["reason"]) == ("unresolved", "approval_attempt_open")
        for key in ("key-1", "other-key"):
            with pytest.raises(ApprovalUnresolvedError) as raised:
                _commit(run_id, key=key)
            assert raised.value.reason == "approval_attempt_open"
        _abandon(tmp_runs, run_id)
        result = _commit(run_id, key="other-key")
        assert result.replayed is False and _approved_count(run_id) == 1
        assert approval_status(run_id)["approval"] == "committed"
        history = _record(tmp_runs, run_id)["history"]
        assert [h["closed_as"] for h in history] == ["abandoned"]  # the crashed attempt left a trace

    def test_crash_after_log_sync_before_completion_is_unresolved_for_every_key(self, tmp_runs):
        run_id = "run-crash-2"
        _persist_pending(run_id)
        _run_crash(tmp_runs, run_id, "before_completion")
        assert _approved_count(run_id) == 1
        for key in ("key-1", "other-key"):
            with pytest.raises(ApprovalUnresolvedError) as raised:
                _commit(run_id, key=key)
            assert raised.value.reason == "approval_unconfirmed"
        assert approval_status(run_id, "key-1") == {
            "run_id": run_id,
            "approval": "unresolved",
            "reason": "approval_unconfirmed",
            "basis": None,
            "key_matches": True,
        }

    def test_crash_after_completion_is_committed_and_replayable(self, tmp_runs):
        run_id = "run-crash-3"
        _persist_pending(run_id)
        _run_crash(tmp_runs, run_id, "after_completion")
        retry = _commit(run_id, key="key-1")
        assert retry.replayed is True and retry.durability == "confirmed"
        assert _approved_count(run_id) == 1
        with pytest.raises(ApprovalAlreadyCommittedError) as raised:
            _commit(run_id, key="other-key")
        assert raised.value.durability == "confirmed"


# ---------------------------------------------------------------------------
# 4. Completion-record failure and intent-record failure
# ---------------------------------------------------------------------------
class TestRecordFailures:
    @pytest.mark.parametrize("outcome", ["unknown", "definitely_not_committed"])
    def test_completion_record_failure_is_unresolved(self, tmp_runs, monkeypatch, outcome):
        """The approval is durable here, but nothing may say so until the record does."""
        run_id = f"run-completion-{outcome}"
        _persist_pending(run_id)
        real = _fail_nth_record_replace(monkeypatch, 2, outcome)
        with pytest.raises(ApprovalUnresolvedError) as raised:
            _commit(run_id)
        assert raised.value.reason == "completion_record_failed"
        monkeypatch.setattr(event_store.LockedRunLog, "replace_approval_record", real)
        with pytest.raises(ApprovalUnresolvedError) as retried:
            _commit(run_id)
        assert retried.value.reason == "approval_unconfirmed"
        assert _approved_count(run_id) == 1

    def test_intent_failure_is_definitely_not_committed_and_retry_succeeds(
        self, tmp_runs, monkeypatch
    ):
        run_id = "run-intent-failure"
        _persist_pending(run_id)
        before = _log_path(tmp_runs, run_id).read_bytes()
        real = _fail_nth_record_replace(monkeypatch, 1, "definitely_not_committed")
        with pytest.raises(EventPersistenceError) as raised:
            _commit(run_id)
        assert raised.value.outcome == "definitely_not_committed"
        assert _log_path(tmp_runs, run_id).read_bytes() == before
        monkeypatch.setattr(event_store.LockedRunLog, "replace_approval_record", real)
        assert _commit(run_id).replayed is False  # same key, nothing was published

    def test_intent_directory_sync_failure_is_still_definitely_not_committed(
        self, tmp_runs, monkeypatch
    ):
        """Rename done, directory sync failed: the log was never touched, so not committed."""
        run_id = "run-intent-dirsync"
        _persist_pending(run_id)
        before = _log_path(tmp_runs, run_id).read_bytes()
        real = _fail_nth_record_replace(monkeypatch, 1, "unknown")
        with pytest.raises(EventPersistenceError) as raised:
            _commit(run_id)
        assert raised.value.outcome == "definitely_not_committed"
        assert _log_path(tmp_runs, run_id).read_bytes() == before
        monkeypatch.setattr(event_store.LockedRunLog, "replace_approval_record", real)
        assert approval_status(run_id)["approval"] == "none"
        assert _commit(run_id, key="another-key").replayed is False

    def test_intent_sync_failure_leaves_the_old_record_and_the_log_untouched(
        self, tmp_runs, monkeypatch
    ):
        run_id = "run-intent-sync"
        _persist_pending(run_id)
        before = _log_path(tmp_runs, run_id).read_bytes()
        real_fsync = event_store.os.fsync

        def fail_record_temp(fd):
            info = os.fstat(fd)
            if stat.S_ISREG(info.st_mode) and not _is_log_fd(fd, _log_path(tmp_runs, run_id)):
                raise OSError("injected record fsync failure (simulated)")
            return real_fsync(fd)

        monkeypatch.setattr(event_store.os, "fsync", fail_record_temp)
        with pytest.raises(EventPersistenceError) as raised:
            _commit(run_id)
        assert raised.value.outcome == "definitely_not_committed"
        assert _log_path(tmp_runs, run_id).read_bytes() == before
        assert not _record_path(tmp_runs, run_id).exists()
        assert [p.name for p in tmp_runs.iterdir() if ".tmp-" in p.name] == []

    def test_prewrite_log_failure_closes_its_own_attempt_and_keeps_the_trace(
        self, tmp_runs, monkeypatch
    ):
        """The writer proved nothing was appended, so it may close its own attempt."""
        run_id = "run-prewrite"
        _persist_pending(run_id)
        real = event_store.LockedRunLog.append_events

        def prewrite_failure(self, events):
            raise EventPersistenceError("definitely_not_committed", OSError("simulated"))

        monkeypatch.setattr(event_store.LockedRunLog, "append_events", prewrite_failure)
        with pytest.raises(EventPersistenceError) as raised:
            _commit(run_id)
        assert raised.value.outcome == "definitely_not_committed"
        monkeypatch.setattr(event_store.LockedRunLog, "append_events", real)
        assert _record(tmp_runs, run_id)["state"] == "closed"
        assert _record(tmp_runs, run_id)["closed_as"] == "not_committed"
        assert approval_status(run_id)["approval"] == "none"
        assert _commit(run_id).replayed is False
        history = _record(tmp_runs, run_id)["history"]
        assert [h["closed_as"] for h in history] == ["not_committed"]


# ---------------------------------------------------------------------------
# 5. Committed-state identity semantics, legacy records, fingerprint compatibility
# ---------------------------------------------------------------------------
class TestCommittedAndLegacy:
    def test_committed_identity_matrix(self, tmp_runs):
        run_id = "run-committed"
        _persist_pending(run_id)
        assert _commit(run_id).durability == "confirmed"
        replay = _commit(run_id)
        assert replay.replayed is True and replay.durability == "confirmed"
        with pytest.raises(IdempotencyConflictError):
            _commit(run_id, draft="Different text.")
        with pytest.raises(IdempotencyConflictError):
            _commit(run_id, by="reviewer-2")
        with pytest.raises(ApprovalAlreadyCommittedError):
            _commit(run_id, key="other-key")

    def _install_legacy(self, tmp_runs, run_id="run-legacy"):
        target = _log_path(tmp_runs, run_id)
        target.write_bytes(LEGACY_FIXTURE.read_bytes())
        return target

    def test_fixture_was_written_by_the_unmodified_baseline_code(self):
        assert hashlib.sha256(LEGACY_FIXTURE.read_bytes()).hexdigest() == (
            "bf5ed7fc95c3cee07c6fc6877318284d6543caf43c4a47b0c1a6716c7eb4afa7"
        )

    def test_request_fingerprint_is_unchanged_from_the_baseline(self):
        stored = json.loads(LEGACY_FIXTURE.read_text().splitlines()[-1])["payload"]["idempotency"]
        identity = _request_identity("run-legacy", "Reviewed text.", "reviewer-1", "legacy-key")
        assert identity.model_dump() == stored == {
            "version": 1,
            "key_sha256": "94eeb7bbe979dd0d2f0bb085172b76a1bc9e61789839480834a9bcb5aaf9c6ef",
            "request_sha256": stored["request_sha256"],
        }

    def test_no_record_same_key_replay_is_served_but_marked_unverified_and_never_synced(
        self, tmp_runs, monkeypatch
    ):
        target = self._install_legacy(tmp_runs)
        before = target.read_bytes()
        syncs = []
        real = event_store.os.fsync
        monkeypatch.setattr(event_store.os, "fsync", lambda fd: (syncs.append(fd), real(fd))[1])
        result = _commit("run-legacy", key="legacy-key")
        assert result.replayed is True and result.durability == "unverified_no_record"
        assert syncs == [] and target.read_bytes() == before
        assert not _record_path(tmp_runs, "run-legacy").exists()  # replay writes nothing
        status = approval_status("run-legacy")
        assert (status["approval"], status["basis"]) == ("unverified", "no_record")

    def test_no_record_conflicts_keep_their_meaning_and_report_unverified(self, tmp_runs):
        self._install_legacy(tmp_runs)
        with pytest.raises(IdempotencyConflictError):
            _commit("run-legacy", key="legacy-key", draft="Different.")
        with pytest.raises(ApprovalAlreadyCommittedError) as raised:
            _commit("run-legacy", key="other-key")
        assert raised.value.durability == "unverified_no_record"

    def test_approval_without_idempotency_metadata_is_unverified(self, tmp_runs):
        target = self._install_legacy(tmp_runs)
        lines = target.read_text().splitlines()
        event = json.loads(lines[-1])
        del event["payload"]["idempotency"]
        lines[-1] = json.dumps(event, separators=(",", ":"))
        target.write_text("\n".join(lines) + "\n")
        with pytest.raises(ApprovalAlreadyCommittedError) as raised:
            _commit("run-legacy", key="legacy-key")
        assert raised.value.durability == "unverified_no_record"

    def test_candidate_writes_the_same_approved_event_shape_as_the_baseline(self, tmp_runs):
        run_id = "run-legacy"
        _persist_pending(run_id)
        _commit(run_id, key="legacy-key")
        new = read_events(run_id)[-1]
        old = json.loads(LEGACY_FIXTURE.read_text().splitlines()[-1])
        assert new["type"] == old["type"] == "approved"
        assert new["payload"]["idempotency"] == old["payload"]["idempotency"]
        assert new["payload"]["final_recommendation"] == old["payload"]["final_recommendation"]
        assert set(new["payload"]) == set(old["payload"])


# ---------------------------------------------------------------------------
# 6. Sidecar integrity
# ---------------------------------------------------------------------------
class TestRecordIntegrity:
    @pytest.mark.parametrize(
        "content",
        [b"not json", b"[]", b'{"v":2}', b"{}", b"\xff\xfe", b"x" * 20000],
        ids=["garbage", "list", "wrong-version", "empty-object", "bad-bytes", "oversized"],
    )
    def test_unreadable_record_is_unresolved_for_any_key(self, tmp_runs, content):
        run_id = "run-bad-record"
        _persist_pending(run_id)
        _record_path(tmp_runs, run_id).write_bytes(content)
        for key in ("key-1", "other-key"):
            with pytest.raises(ApprovalUnresolvedError) as raised:
                _commit(run_id, key=key)
            assert raised.value.reason == "approval_record_unreadable"

    def test_committed_record_without_an_approved_event_is_unsafe_history(self, tmp_runs):
        source, target = "run-source", "run-target"
        _persist_pending(source)
        _commit(source)
        _persist_pending(target)
        _record_path(tmp_runs, target).write_bytes(_record_path(tmp_runs, source).read_bytes())
        with pytest.raises(ApprovalAuditConflictError) as raised:
            _commit(target)
        assert raised.value.reason == "committed_record_without_event"

    def test_committed_record_for_different_approved_bytes_is_unsafe_history(self, tmp_runs):
        run_id = "run-rewritten"
        _persist_pending(run_id)
        _commit(run_id)
        log = _log_path(tmp_runs, run_id)
        events = read_events(run_id)
        events[-1]["timestamp"] = "2026-01-01T00:00:00Z"
        log.write_bytes(
            b"".join(json.dumps(e, ensure_ascii=False, separators=(",", ":")).encode() + b"\n" for e in events)
        )
        with pytest.raises(ApprovalAuditConflictError) as raised:
            _commit(run_id)
        assert raised.value.reason == "approval_record_mismatch"

    def test_malformed_log_with_an_open_intent_is_unresolved_not_a_plain_conflict(
        self, tmp_runs, monkeypatch
    ):
        run_id = "run-torn"
        _persist_pending(run_id)
        _fail_nth_record_replace(monkeypatch, 2, "unknown")
        with pytest.raises(ApprovalUnresolvedError):
            _commit(run_id)
        with _log_path(tmp_runs, run_id).open("ab") as stream:
            stream.write(b'{"type":"torn')
        with pytest.raises(ApprovalUnresolvedError):
            _commit(run_id)

    def test_sidecar_is_invisible_to_replay_and_run_discovery(self, tmp_runs):
        run_id = "run-invisible"
        _persist_pending(run_id)
        _commit(run_id)
        assert sorted(p.name for p in tmp_runs.glob("*.jsonl")) == [f"{run_id}.jsonl"]
        assert run_exists(run_id) and not run_exists(f"{run_id}.approval")


# ---------------------------------------------------------------------------
# 7. an attempt reported unresolved is never silently superseded
# ---------------------------------------------------------------------------
class TestAttemptsAreNeverSilentlySuperseded:
    def test_vanished_unsynced_approval_stays_unresolved_for_every_key_and_body(
        self, tmp_runs, monkeypatch
    ):
        """If unsynced pages vanish, the status must never fall back to
        'none' and allow a different key and text to supersede the first attempt."""
        run_id = "run-d1"
        before = _open_attempt_without_event(tmp_runs, monkeypatch, run_id)
        assert _approved_count(run_id) == 0
        status = approval_status(run_id)
        assert (status["approval"], status["reason"]) == ("unresolved", "approval_attempt_open")
        for key, draft in (("key-1", "Reviewed text."), ("key-2", "Different text."), ("key-1", "Edited.")):
            with pytest.raises(ApprovalUnresolvedError) as raised:
                _commit(run_id, key=key, draft=draft)
            assert raised.value.reason == "approval_attempt_open"
        assert _log_path(tmp_runs, run_id).read_bytes() == before
        with pytest.raises(ApprovalRecoveryRefusedError):  # nothing durable to confirm
            _confirm(tmp_runs, run_id)

    def test_abandon_closes_the_attempt_keeps_the_old_record_and_unblocks(
        self, tmp_runs, monkeypatch
    ):
        run_id = "run-d1b"
        _open_attempt_without_event(tmp_runs, monkeypatch, run_id)
        intent_bytes = _record_path(tmp_runs, run_id).read_bytes()
        closed = _abandon(
            tmp_runs, run_id, evidence="restart_observed", note="log re-read after reboot: no approved event"
        )
        assert closed["state"] == "closed" and closed["closed_as"] == "abandoned"
        prior = [p for p in tmp_runs.iterdir() if ".approval.prior-" in p.name]
        assert len(prior) == 1 and prior[0].read_bytes() == intent_bytes  # byte-exact copy
        assert approval_status(run_id)["approval"] == "none"
        result = _commit(run_id, key="key-2", draft="Different text.")
        assert result.replayed is False
        record = _record(tmp_runs, run_id)
        assert record["state"] == "committed" and len(record["history"]) == 1
        entry = record["history"][0]
        assert entry["closed_as"] == "abandoned"
        assert entry["key_sha256"] == hashlib.sha256(b"key-1").hexdigest()  # attempt 1 is on record
        assert entry["resolution"]["evidence"] == "restart_observed"

    def test_abandon_is_bound_to_the_record_and_to_the_absence_of_an_approved_event(
        self, tmp_runs, monkeypatch
    ):
        run_id = "run-d1c"
        _open_attempt_without_event(tmp_runs, monkeypatch, run_id)
        record_before = _record_path(tmp_runs, run_id).read_bytes()
        with pytest.raises(ApprovalRecoveryRefusedError) as raised:
            _abandon(tmp_runs, run_id, record_sha256="0" * 64)
        assert raised.value.reason == "record_changed"
        assert _record_path(tmp_runs, run_id).read_bytes() == record_before
        other = "run-d1d"
        _open_attempt_with_event(tmp_runs, monkeypatch, other)
        with pytest.raises(ApprovalRecoveryRefusedError) as raised:
            _abandon(tmp_runs, other)
        assert raised.value.reason == "approved_event_present"

    def test_a_writer_that_proves_nothing_was_appended_closes_its_own_attempt(
        self, tmp_runs, monkeypatch
    ):
        run_id = "run-d1e"
        _persist_pending(run_id)
        real_append = event_store.LockedRunLog.append_events
        monkeypatch.setattr(
            event_store.LockedRunLog,
            "append_events",
            lambda self, events: (_ for _ in ()).throw(
                EventPersistenceError("definitely_not_committed", OSError("simulated"))
            ),
        )
        with pytest.raises(EventPersistenceError):
            _commit(run_id)
        monkeypatch.setattr(event_store.LockedRunLog, "append_events", real_append)
        assert approval_status(run_id)["approval"] == "none"  # no operator needed
        assert _commit(run_id).replayed is False

    def test_when_the_close_itself_fails_the_attempt_stays_open(self, tmp_runs, monkeypatch):
        run_id = "run-d1f"
        _persist_pending(run_id)
        real_replace = event_store.LockedRunLog.replace_approval_record
        calls = {"n": 0}

        def replace(self, data):
            calls["n"] += 1
            if calls["n"] == 2:
                raise EventPersistenceError("definitely_not_committed", OSError("close failed"))
            return real_replace(self, data)

        monkeypatch.setattr(
            event_store.LockedRunLog,
            "append_events",
            lambda self, events: (_ for _ in ()).throw(
                EventPersistenceError("definitely_not_committed", OSError("simulated"))
            ),
        )
        monkeypatch.setattr(event_store.LockedRunLog, "replace_approval_record", replace)
        with pytest.raises(ApprovalUnresolvedError) as raised:
            _commit(run_id)
        assert raised.value.reason == "approval_attempt_open"
        monkeypatch.undo()
        monkeypatch.setattr("app.event_store.DATA_DIR", tmp_runs.parent)
        status = approval_status(run_id)
        assert (status["approval"], status["reason"]) == ("unresolved", "approval_attempt_open")

    def test_the_history_is_bounded_and_counts_what_it_dropped(self, tmp_runs, monkeypatch):
        run_id = "run-d1g"
        _persist_pending(run_id)
        real_append = event_store.LockedRunLog.append_events
        monkeypatch.setattr(
            event_store.LockedRunLog,
            "append_events",
            lambda self, events: (_ for _ in ()).throw(
                EventPersistenceError("definitely_not_committed", OSError("simulated"))
            ),
        )
        for _ in range(10):
            with pytest.raises(EventPersistenceError):
                _commit(run_id)
        monkeypatch.setattr(event_store.LockedRunLog, "append_events", real_append)
        _commit(run_id)
        record = _record(tmp_runs, run_id)
        assert len(record["history"]) == 8 and record["history_dropped"] == 2
        assert len(_record_path(tmp_runs, run_id).read_bytes()) < event_store.APPROVAL_RECORD_MAX_BYTES


# ---------------------------------------------------------------------------
# 8. interrupted bootstrap has a supported exit (real child process killed)
# ---------------------------------------------------------------------------
def _seed_cache_run(run_id: str) -> None:
    from app import state

    mock = deepcopy(json.loads(MOCK_RUN_PATH.read_text(encoding="utf-8")))
    mock["run_id"] = run_id
    mock["events"][0]["payload"]["run_id"] = run_id
    state.seed(run_id, mock)


def _bootstrap_crash_worker(data_dir, run_id, point):
    event_store.DATA_DIR = Path(data_dir)
    real_replace = event_store.LockedRunLog.replace_approval_record
    calls = {"n": 0}

    def die(*_args, **_kwargs):
        os.kill(os.getpid(), signal.SIGKILL)

    if point == "after_log_created":
        event_store.LockedRunLog.replace_approval_record = die
    elif point == "after_intent":
        event_store.LockedRunLog.append_events = die
    else:  # before_completion

        def replace(self, data):
            calls["n"] += 1
            if calls["n"] == 2:
                die()
            real_replace(self, data)

        event_store.LockedRunLog.replace_approval_record = replace
    commit_approval(
        run_id,
        draft_text="Reviewed text.",
        approved_by="reviewer-1",
        idempotency_key="key-1",
        bootstrap_events=_pending_events(run_id),
    )


class TestInterruptedBootstrapHasASupportedExit:
    @pytest.mark.parametrize(
        ("point", "state", "reason", "code"),
        [
            ("after_log_created", "unsafe_history", "bootstrap_interrupted", 409),
            ("after_intent", "unresolved", "approval_attempt_open", 503),
            ("before_completion", "unresolved", "approval_unconfirmed", 503),
        ],
    )
    def test_surfaces_agree_after_a_kill_and_the_operator_can_finish(
        self, client, tmp_runs, point, state, reason, code
    ):
        """An interrupted bootstrap must yield a consistent, actionable status."""
        run_id = f"run-d2-{point.replace('_', '-')}"
        _seed_cache_run(run_id)
        ctx = multiprocessing.get_context("spawn")
        child = ctx.Process(target=_bootstrap_crash_worker, args=(str(tmp_runs.parent), run_id, point))
        child.start()
        child.join(30)
        assert child.exitcode == -signal.SIGKILL

        status = approval_status(run_id)
        assert (status["approval"], status["reason"]) == (state, reason)
        body = {"draft_text": "Reviewed text.", "approved_by": "reviewer-1"}
        refused = client.post(f"/runs/{run_id}/approve", json=body, headers={"Idempotency-Key": "key-1"})
        assert refused.status_code == code and refused.json()["reason"] == reason
        other = client.post(f"/runs/{run_id}/approve", json=body, headers={"Idempotency-Key": "key-2"})
        assert other.status_code == code and other.json()["reason"] == reason

        if point == "before_completion":
            resolved = _confirm(tmp_runs, run_id, evidence="independent_copy")
            assert resolved["resolution"]["binding"] == "record"
            replay = client.post(f"/runs/{run_id}/approve", json=body, headers={"Idempotency-Key": "key-1"})
            assert replay.status_code == 200
            assert replay.headers["Approval-Durability"] == "operator-attested"
        else:
            _abandon(tmp_runs, run_id)
            assert approval_status(run_id)["approval"] == "none"
            done = client.post(f"/runs/{run_id}/approve", json=body, headers={"Idempotency-Key": "key-2"})
            assert done.status_code == 200
            assert done.headers["Approval-Durability"] == "confirmed"
        assert _approved_count(run_id) == 1
        assert approval_status(run_id)["approval"] == "committed"


# ---------------------------------------------------------------------------
# 9. one story across POST, GET, replay, approval-status and the header
# ---------------------------------------------------------------------------
def _surfaces(client, run_id, key="key-1"):
    body = {"draft_text": "Reviewed text.", "approved_by": "reviewer-1"}
    got = client.get(f"/runs/{run_id}")
    replayed = client.get(f"/runs/{run_id}/replay")
    status = client.get(f"/runs/{run_id}/approval-status", headers={"Idempotency-Key": key})
    posted = client.post(f"/runs/{run_id}/approve", json=body, headers={"Idempotency-Key": key})
    return {
        "get_status": got.json().get("status"),
        "get_state": got.json().get("approval_state"),
        "replay_state": replayed.json().get("approval_state"),
        "status_endpoint": {k: status.json()[k] for k in ("approval", "reason", "basis")},
        "post": (posted.status_code, posted.json().get("outcome"), posted.json().get("reason")),
        "header": posted.headers.get("Approval-Durability"),
    }


def _state(state, reason=None, basis=None):
    return {"state": state, "reason": reason, "basis": basis}


class TestOneStoryAcrossSurfaces:
    """The expected values below are written by hand from the contract, not from the code."""

    def test_committed(self, client, tmp_runs):
        _persist_pending("run-s1")
        _commit("run-s1")
        assert _surfaces(client, "run-s1") == {
            "get_status": "approved",
            "get_state": _state("committed", None, "automatic"),
            "replay_state": _state("committed", None, "automatic"),
            "status_endpoint": {"approval": "committed", "reason": None, "basis": "automatic"},
            "post": (200, None, None),
            "header": "confirmed",
        }

    def test_unresolved_with_a_readable_event_is_not_presented_as_approved(
        self, client, tmp_runs, monkeypatch
    ):
        """GET must distinguish an approved event from unresolved durability."""
        _open_attempt_with_event(tmp_runs, monkeypatch, "run-s2")
        seen = _surfaces(client, "run-s2")
        assert seen["get_status"] == "approved"  # the log projection, unchanged by design
        assert seen["get_state"] == seen["replay_state"] == _state("unresolved", "approval_unconfirmed")
        assert seen["status_endpoint"] == {"approval": "unresolved", "reason": "approval_unconfirmed", "basis": None}
        assert seen["post"] == (503, "unresolved", "approval_unconfirmed") and seen["header"] is None

    def test_unresolved_without_an_event(self, client, tmp_runs, monkeypatch):
        _open_attempt_without_event(tmp_runs, monkeypatch, "run-s3")
        seen = _surfaces(client, "run-s3")
        assert seen["get_status"] == "approval_requested"
        assert seen["get_state"] == seen["replay_state"] == _state("unresolved", "approval_attempt_open")
        assert seen["post"] == (503, "unresolved", "approval_attempt_open") and seen["header"] is None

    def test_approval_without_a_record_is_unverified_and_says_why(self, client, tmp_runs):
        (tmp_runs / "run-legacy.jsonl").write_bytes(LEGACY_FIXTURE.read_bytes())
        seen = _surfaces(client, "run-legacy", key="legacy-key")
        assert seen["get_state"] == seen["replay_state"] == _state("unverified", None, "no_record")
        assert seen["post"] == (200, None, None) and seen["header"] == "unverified-no-record"

    def test_a_record_that_does_not_match_the_log_is_unsafe(self, client, tmp_runs):
        _persist_pending("run-s5")
        _commit("run-s5")
        log = _log_path(tmp_runs, "run-s5")
        events = read_events("run-s5")
        events[-1]["timestamp"] = "2026-01-01T00:00:00Z"
        log.write_bytes(
            b"".join(json.dumps(e, ensure_ascii=False, separators=(",", ":")).encode() + b"\n" for e in events)
        )
        seen = _surfaces(client, "run-s5")
        assert seen["get_state"] == seen["replay_state"] == _state("unsafe_history", "approval_record_mismatch")
        assert seen["post"] == (409, "conflict", "approval_record_mismatch") and seen["header"] is None

    def test_operator_attested_is_distinct_from_confirmed(self, client, tmp_runs, monkeypatch):
        _open_attempt_with_event(tmp_runs, monkeypatch, "run-s6")
        _confirm(tmp_runs, "run-s6")
        seen = _surfaces(client, "run-s6")
        assert seen["get_state"] == _state("committed", None, "operator_attested")
        assert seen["post"] == (200, None, None) and seen["header"] == "operator-attested"

    def test_get_and_replay_read_the_log_and_the_record_under_one_lock(
        self, tmp_runs, monkeypatch
    ):
        """Two reads under two locks could show a commit's log with the previous record."""
        from app import approval

        _persist_pending("run-s7")
        _commit("run-s7")
        acquisitions = []
        real = approval.locked_run_log

        def counting(*args, **kwargs):
            acquisitions.append(kwargs.get("exclusive", True))
            return real(*args, **kwargs)

        monkeypatch.setattr(approval, "locked_run_log", counting)
        projection = read_run_projection("run-s7")
        assert projection.approval_state.state == "committed"
        assert acquisitions == [False]  # exactly one shared acquisition

    def test_a_missing_run_has_no_projection(self, tmp_runs):
        assert read_run_projection("run-nobody") is None


# ---------------------------------------------------------------------------
# 10. operator attestation is bound, evidenced and never called "confirmed"
# ---------------------------------------------------------------------------
class TestOperatorAttestation:
    def test_confirm_needs_the_exact_line_and_states_its_evidence(self, tmp_runs, monkeypatch):
        run_id = "run-d4a"
        _open_attempt_with_event(tmp_runs, monkeypatch, run_id)
        log_before = _log_path(tmp_runs, run_id).read_bytes()
        record_before = _record_path(tmp_runs, run_id).read_bytes()
        with pytest.raises(ApprovalRecoveryRefusedError) as raised:
            _confirm(tmp_runs, run_id, line_sha256="0" * 64)
        assert raised.value.reason == "line_sha256_mismatch"
        for bad in ({"evidence": "trust_me"}, {"note": " "}, {"note": "x" * 201}, {"line_sha256": "abc"}):
            with pytest.raises(ValueError):
                _confirm(tmp_runs, run_id, **bad)
        assert _log_path(tmp_runs, run_id).read_bytes() == log_before
        assert _record_path(tmp_runs, run_id).read_bytes() == record_before

    def test_restart_observed_requires_a_different_kernel_boot(self, tmp_runs, monkeypatch):
        run_id = "run-d4b"
        monkeypatch.setattr("app.approval._boot_id", lambda: "boot-A")
        _open_attempt_with_event(tmp_runs, monkeypatch, run_id)
        assert _record(tmp_runs, run_id)["boot_id"] == "boot-A"
        with pytest.raises(ApprovalRecoveryRefusedError) as raised:  # same boot proves nothing
            _confirm(tmp_runs, run_id, evidence="restart_observed")
        assert raised.value.reason == "boot_unchanged"
        monkeypatch.setattr("app.approval._boot_id", lambda: None)
        with pytest.raises(ApprovalRecoveryRefusedError) as raised:
            _confirm(tmp_runs, run_id, evidence="restart_observed")
        assert raised.value.reason == "boot_identity_unavailable"
        assert approval_status(run_id)["approval"] == "unresolved"
        monkeypatch.setattr("app.approval._boot_id", lambda: "boot-B")
        resolved = _confirm(tmp_runs, run_id, evidence="restart_observed")
        assert resolved["resolution"]["boot_id_at_attempt"] == "boot-A"
        assert resolved["resolution"]["boot_id_at_resolution"] == "boot-B"

    def test_a_confirmed_attempt_is_reported_as_operator_attested(self, tmp_runs, monkeypatch):
        run_id = "run-d4c"
        _open_attempt_with_event(tmp_runs, monkeypatch, run_id)
        intent = _record(tmp_runs, run_id)
        log_before = _log_path(tmp_runs, run_id).read_bytes()
        resolved = _confirm(tmp_runs, run_id, note="read back from the replica")
        assert _log_path(tmp_runs, run_id).read_bytes() == log_before  # never edits the log
        assert resolved["state"] == "committed" and resolved["op"] == intent["op"]
        resolution = resolved["resolution"]
        assert resolution["by"] == "operator" and resolution["evidence"] == "independent_copy"
        assert resolution["binding"] == "record"
        assert resolution["replaced_record_sha256"] == hashlib.sha256(
            json.dumps(intent, ensure_ascii=True, separators=(",", ":"), sort_keys=True).encode() + b"\n"
        ).hexdigest()
        status = approval_status(run_id, "key-1")
        assert (status["approval"], status["basis"], status["key_matches"]) == ("committed", "operator_attested", True)
        replay = _commit(run_id, key="key-1")
        assert replay.replayed is True and replay.durability == "operator_attested"
        with pytest.raises(ApprovalAlreadyCommittedError) as other:
            _commit(run_id, key="key-2")
        assert other.value.durability == "operator_attested"

    def test_confirm_is_refused_outside_the_unconfirmed_states(self, tmp_runs):
        run_id = "run-d4d"
        _persist_pending(run_id)
        with pytest.raises(ApprovalRecoveryRefusedError):
            _confirm(tmp_runs, run_id, line_sha256="0" * 64)
        _commit(run_id)
        with pytest.raises(ApprovalRecoveryRefusedError) as raised:
            _confirm(tmp_runs, run_id)
        assert raised.value.reason == "not_applicable"

    def test_losing_the_record_degrades_to_unverified_and_says_so(self, tmp_runs):
        """Known limitation, now labelled honestly: a record that is gone cannot be told
        apart from an approval written before records existed, so it is never 'confirmed'."""
        run_id = "run-d4e"
        _persist_pending(run_id)
        _commit(run_id)
        os.rename(_record_path(tmp_runs, run_id), tmp_runs / "moved-aside-by-the-test")
        status = approval_status(run_id)
        assert (status["approval"], status["basis"]) == ("unverified", "no_record")
        assert _commit(run_id).durability == "unverified_no_record"


# ---------------------------------------------------------------------------
# 11. corrupt or mismatched records have a bound, recorded recovery path
# ---------------------------------------------------------------------------
class TestRecordCorruptionRecovery:
    def _committed(self, tmp_runs, run_id):
        _persist_pending(run_id)
        _commit(run_id)
        return _record_path(tmp_runs, run_id)

    def test_intent_naming_the_wrong_line_is_confirmed_only_with_the_right_hash(self, tmp_runs):
        run_id = "run-d5a"
        record_file = self._committed(tmp_runs, run_id)
        record = json.loads(record_file.read_bytes())
        record["state"] = "intent"
        record["approved_line_sha256"] = ("0" if record["approved_line_sha256"][0] != "0" else "1") + record["approved_line_sha256"][1:]
        tampered = json.dumps(record, ensure_ascii=True, separators=(",", ":"), sort_keys=True).encode() + b"\n"
        record_file.write_bytes(tampered)
        assert approval_status(run_id)["approval"] == "unresolved"
        with pytest.raises(ApprovalRecoveryRefusedError):
            _confirm(tmp_runs, run_id, line_sha256="f" * 64)
        resolved = _confirm(tmp_runs, run_id)
        assert resolved["resolution"]["binding"] == "operator_hash"
        prior = [p for p in tmp_runs.iterdir() if ".approval.prior-" in p.name]
        assert len(prior) == 1 and prior[0].read_bytes() == tampered
        assert approval_status(run_id)["basis"] == "operator_attested"

    @pytest.mark.parametrize("garbage", [b"{not json", b"\xff\xfe\x00", b"[]"])
    def test_garbage_record_after_a_commit_is_recoverable_with_evidence(self, tmp_runs, garbage):
        run_id = "run-d5b-" + hashlib.sha256(garbage).hexdigest()[:6]
        record_file = self._committed(tmp_runs, run_id)
        record_file.write_bytes(garbage)
        status = approval_status(run_id)
        assert (status["approval"], status["reason"]) == ("unresolved", "approval_record_unreadable")
        with pytest.raises(ApprovalUnresolvedError):
            _commit(run_id)
        _confirm(tmp_runs, run_id)
        prior = [p for p in tmp_runs.iterdir() if ".approval.prior-" in p.name]
        assert len(prior) == 1 and prior[0].read_bytes() == garbage  # nothing was lost
        assert approval_status(run_id)["approval"] == "committed"

    def test_committed_record_for_different_bytes_needs_an_operator_hash(self, tmp_runs):
        run_id = "run-d5c"
        self._committed(tmp_runs, run_id)
        events = read_events(run_id)
        events[-1]["timestamp"] = "2026-01-01T00:00:00Z"
        _log_path(tmp_runs, run_id).write_bytes(
            b"".join(json.dumps(e, ensure_ascii=False, separators=(",", ":")).encode() + b"\n" for e in events)
        )
        assert approval_status(run_id)["reason"] == "approval_record_mismatch"
        with pytest.raises(ApprovalRecoveryRefusedError):
            _confirm(tmp_runs, run_id, line_sha256="a" * 64)
        assert _confirm(tmp_runs, run_id)["resolution"]["binding"] == "operator_hash"

    def test_unreadable_record_with_no_approval_is_abandoned_not_confirmed(self, tmp_runs):
        run_id = "run-d5d"
        _persist_pending(run_id)
        _record_path(tmp_runs, run_id).write_bytes(b"\x00garbage")
        assert approval_status(run_id)["reason"] == "approval_record_unreadable"
        with pytest.raises(ApprovalRecoveryRefusedError):
            _confirm(tmp_runs, run_id)
        _abandon(tmp_runs, run_id)
        assert approval_status(run_id)["approval"] == "none"
        assert _commit(run_id).replayed is False

    def test_committed_record_without_an_event_can_be_abandoned_with_a_trace(self, tmp_runs):
        source, target = "run-d5e-src", "run-d5e"
        self._committed(tmp_runs, source)
        _persist_pending(target)
        _record_path(tmp_runs, target).write_bytes(_record_path(tmp_runs, source).read_bytes())
        status = approval_status(target)
        assert (status["approval"], status["reason"]) == ("unsafe_history", "committed_record_without_event")
        _abandon(tmp_runs, target)
        assert approval_status(target)["approval"] == "none"
        _commit(target, key="key-9")
        assert [h["closed_as"] for h in _record(tmp_runs, target)["history"]] == ["abandoned"]

    def test_a_log_that_cannot_be_parsed_has_no_tool_exit_by_design(self, tmp_runs, monkeypatch):
        """Documented manual case: neither command may act on bytes it cannot read."""
        run_id = "run-d5f"
        _open_attempt_with_event(tmp_runs, monkeypatch, run_id)
        with _log_path(tmp_runs, run_id).open("ab") as stream:
            stream.write(b'{"type":"torn')
        info = inspect_approval(run_id)
        assert info["confirm_refusal"] == "log_not_parseable" and info["abandon_refusal"] == "log_not_parseable"
        with pytest.raises(ApprovalRecoveryRefusedError):
            _confirm(tmp_runs, run_id)
        with pytest.raises(ApprovalRecoveryRefusedError):
            _abandon(tmp_runs, run_id)

    def test_an_empty_log_without_a_record_is_cleared_with_the_absent_token(self, tmp_runs):
        run_id = "run-d5g"
        _log_path(tmp_runs, run_id).write_bytes(b"")
        status = approval_status(run_id)
        assert (status["approval"], status["reason"]) == ("unsafe_history", "bootstrap_interrupted")
        with pytest.raises(ApprovalRecoveryRefusedError):
            _abandon(tmp_runs, run_id, record_sha256="0" * 64)
        _abandon(tmp_runs, run_id, record_sha256="absent")
        assert approval_status(run_id)["approval"] == "none"
        assert [p.name for p in tmp_runs.iterdir() if ".prior-" in p.name] == []  # nothing replaced

    def test_inspect_names_the_bytes_each_command_must_be_bound_to(self, tmp_runs, monkeypatch):
        run_id = "run-d5h"
        _open_attempt_with_event(tmp_runs, monkeypatch, run_id)
        info = inspect_approval(run_id)
        assert info["record_sha256"] == _record_sha(tmp_runs, run_id)
        assert info["last_line_sha256"] == _last_line_sha(tmp_runs, run_id)
        assert info["confirm_refusal"] is None and info["abandon_refusal"] == "approved_event_present"


# ---------------------------------------------------------------------------
# 12. Operator command line
# ---------------------------------------------------------------------------
class TestOperatorCommandLine:
    def _run(self, tmp_runs, *args):
        env = {**os.environ, "PYTHONPATH": str(BACKEND), "PYTHONDONTWRITEBYTECODE": "1"}
        done = subprocess.run(
            [sys.executable, "-B", "-m", "app.approval_recovery", *args, "--data-dir", str(tmp_runs.parent)],
            cwd=BACKEND, env=env, capture_output=True, text=True, timeout=60,
        )
        return done.returncode, (json.loads(done.stdout) if done.stdout.strip() else None), done.stderr

    def test_status_then_confirm_with_the_printed_bindings(self, tmp_runs, monkeypatch):
        run_id = "run-cli1"
        _open_attempt_with_event(tmp_runs, monkeypatch, run_id)
        code, info, _ = self._run(tmp_runs, "status", run_id)
        assert code == 0 and info["approval"] == "unresolved" and info["confirm_refusal"] is None
        code, out, _ = self._run(tmp_runs, "confirm", run_id, "--line-sha256", "0" * 64, "--evidence", "other", "--note", "n")
        assert code == 2 and out["reason"] == "line_sha256_mismatch"
        code, _, err = self._run(tmp_runs, "confirm", run_id, "--evidence", "other", "--note", "n")
        assert code == 2 and "--line-sha256" in err  # the hash is mandatory
        code, out, _ = self._run(
            tmp_runs, "confirm", run_id, "--line-sha256", info["last_line_sha256"], "--evidence", "independent_copy", "--note", "replica read"
        )
        assert code == 0 and out["state"] == "committed"
        assert self._run(tmp_runs, "status", run_id)[1]["basis"] == "operator_attested"

    def test_abandon_with_the_printed_record_hash(self, tmp_runs, monkeypatch):
        run_id = "run-cli2"
        _open_attempt_without_event(tmp_runs, monkeypatch, run_id)
        code, info, _ = self._run(tmp_runs, "status", run_id)
        assert code == 0 and info["abandon_refusal"] is None and info["confirm_refusal"] == "not_applicable"
        code, out, _ = self._run(tmp_runs, "abandon", run_id, "--record-sha256", "e" * 64, "--evidence", "other", "--note", "n")
        assert code == 2 and out["reason"] == "record_changed"
        code, out, _ = self._run(
            tmp_runs, "abandon", run_id, "--record-sha256", info["record_sha256"], "--evidence", "restart_observed", "--note", "re-read after reboot"
        )
        assert code == 0 and out["state"] == "closed"
        assert self._run(tmp_runs, "status", run_id)[1]["approval"] == "none"

    def test_bad_run_id_and_missing_run(self, tmp_runs):
        assert self._run(tmp_runs, "status", "../x")[:2] == (2, {"error": "invalid_run_id"})
        assert self._run(tmp_runs, "status", "run-nobody")[:2] == (2, {"error": "run_not_found"})


# ---------------------------------------------------------------------------
# 13. HTTP outcomes (machine-readable, string detail preserved)
# ---------------------------------------------------------------------------
class TestRouteOutcomes:
    def _post(self, client, run_id, key="route-key", body=None):
        return client.post(
            f"/runs/{run_id}/approve", json=body or {}, headers={"Idempotency-Key": key}
        )

    def test_success_replay_and_conflict_outcomes(self, client, tmp_runs):
        run_id = "run-route-ok"
        _seed_cache_run(run_id)
        first = self._post(client, run_id)
        assert first.status_code == 200
        assert first.headers["Approval-Durability"] == "confirmed"
        assert first.headers["Idempotency-Replayed"] == "false"
        assert first.json()["approval_state"] == _state("committed", None, "automatic")
        replay = self._post(client, run_id)
        assert replay.status_code == 200 and replay.headers["Idempotency-Replayed"] == "true"
        reused = self._post(client, run_id, body={"draft_text": "Changed."})
        assert (reused.status_code, reused.json()["outcome"], reused.json()["reason"]) == (409, "conflict", "key_reused")
        other = self._post(client, run_id, key="other-key")
        assert other.status_code == 409
        assert other.json() == {
            "detail": "Run already approved",
            "outcome": "conflict",
            "reason": "already_approved",
            "retry": "never",
            "durability": "confirmed",
        }
        status = client.get(f"/runs/{run_id}/approval-status", headers={"Idempotency-Key": "route-key"})
        assert status.json() == {"run_id": run_id, "approval": "committed", "reason": None, "basis": "automatic", "key_matches": True}

    def test_no_record_replay_header_and_status(self, client, tmp_runs):
        run_id = "run-legacy"
        _log_path(tmp_runs, run_id).write_bytes(LEGACY_FIXTURE.read_bytes())
        replay = self._post(client, run_id, key="legacy-key", body={"draft_text": "Reviewed text.", "approved_by": "reviewer-1"})
        assert replay.status_code == 200
        assert replay.headers["Approval-Durability"] == "unverified-no-record"
        assert client.get(f"/runs/{run_id}/approval-status").json()["approval"] == "unverified"

    def test_pre_write_failure_is_not_committed_with_same_key_retry(self, client, tmp_runs, monkeypatch):
        run_id = "run-route-prewrite"
        _persist_pending(run_id)
        _fail_nth_record_replace(monkeypatch, 1, "definitely_not_committed")
        failed = self._post(client, run_id)
        assert failed.status_code == 503
        assert (failed.json()["outcome"], failed.json()["reason"], failed.json()["retry"]) == (
            "not_committed", "pre_write_failure", "same_key",
        )
        assert isinstance(failed.json()["detail"], str)

    def test_first_approval_that_leaves_an_empty_log_is_not_called_retryable(self, client, tmp_runs, monkeypatch):
        """The answer matches what status will say next: only an operator can clear this."""
        run_id = "run-route-bootstrap-fail"
        _seed_cache_run(run_id)
        _fail_nth_record_replace(monkeypatch, 1, "definitely_not_committed")
        failed = self._post(client, run_id)
        assert failed.status_code == 503
        assert (failed.json()["outcome"], failed.json()["reason"], failed.json()["retry"]) == (
            "not_committed", "bootstrap_interrupted", "operator",
        )
        assert approval_status(run_id)["reason"] == "bootstrap_interrupted"

    def test_every_error_keeps_a_string_detail(self, client, tmp_runs, monkeypatch):
        run_id = "run-route-detail"
        _persist_pending(run_id)
        real = _fail_log_fsync(monkeypatch, _log_path(tmp_runs, run_id))
        unresolved = self._post(client, run_id)
        monkeypatch.setattr(event_store.os, "fsync", real)
        conflict = self._post(client, run_id, key="other-key")
        for response in (unresolved, conflict):
            assert isinstance(response.json()["detail"], str)
            assert {"outcome", "reason", "retry"} <= set(response.json())
        assert unresolved.json()["outcome"] == conflict.json()["outcome"] == "unresolved"

    def test_status_endpoint_validates_key_and_missing_run(self, client, tmp_runs):
        assert client.get("/runs/run-nope/approval-status").status_code == 404
        _persist_pending("run-status-key")
        bad = client.get("/runs/run-status-key/approval-status", headers={"Idempotency-Key": "bad key"})
        assert bad.status_code == 400
        none = client.get("/runs/run-status-key/approval-status")
        assert none.json() == {"run_id": "run-status-key", "approval": "none", "reason": None, "basis": None, "key_matches": None}

    def test_the_status_endpoint_does_not_expose_hashes_or_operator_bindings(self, client, tmp_runs, monkeypatch):
        _open_attempt_with_event(tmp_runs, monkeypatch, "run-nohash")
        body = client.get("/runs/run-nohash/approval-status", headers={"Idempotency-Key": "key-1"}).json()
        assert set(body) == {"run_id", "approval", "reason", "basis", "key_matches"}


# ---------------------------------------------------------------------------
# 14. Shadow model: random fault sequences against an independent state machine
# ---------------------------------------------------------------------------
class TestShadowModel:
    """Model of the approval contract written from the specification, not from the code:

    record in {none, closed, intent, committed}; `approved` = the log holds an approved event.
    An open attempt (intent) refuses every approve request. The writer closes only attempts it
    can prove did not append. confirm applies iff approved and intent; abandon iff not approved
    and intent. A vanished event (dirty pages lost) leaves the intent open.
    """

    FAULTS = ("none", "intent_fail", "prewrite_fail", "append_unknown", "append_vanish", "completion_fail")

    def _apply(self, monkeypatch, tmp_runs, run_id, fault):
        log = _log_path(tmp_runs, run_id)
        if fault == "intent_fail":
            _fail_nth_record_replace(monkeypatch, 1, "definitely_not_committed")
        elif fault == "completion_fail":
            _fail_nth_record_replace(monkeypatch, 2, "unknown")
        elif fault == "prewrite_fail":
            def boom(self, events):
                raise EventPersistenceError("definitely_not_committed", OSError("simulated"))
            monkeypatch.setattr(event_store.LockedRunLog, "append_events", boom)
        elif fault in ("append_unknown", "append_vanish"):
            _fail_log_fsync(monkeypatch, log)

    def _expected(self, model, key, draft, fault):
        if model["record"] == "intent":
            return "unresolved"
        if model["approved"]:
            if key == model["key"]:
                return "replay" if draft == model["draft"] else "key_reused"
            return "already_approved"
        if fault == "intent_fail":
            return "not_committed"
        if fault == "prewrite_fail":
            model["record"] = "closed"
            return "not_committed"
        if fault in ("append_unknown", "completion_fail"):
            model.update(approved=True, key=key, draft=draft, record="intent")
            return "unresolved"
        if fault == "append_vanish":
            model.update(approved=False, record="intent")
            return "unresolved"
        model.update(approved=True, key=key, draft=draft, record="committed")
        return "committed"

    def _actual(self, run_id, key, draft):
        try:
            result = _commit(run_id, key=key, draft=draft)
        except ApprovalUnresolvedError:
            return "unresolved"
        except EventPersistenceError as exc:
            assert exc.outcome == "definitely_not_committed"
            return "not_committed"
        except IdempotencyConflictError:
            return "key_reused"
        except ApprovalAlreadyCommittedError:
            return "already_approved"
        return "replay" if result.replayed else "committed"

    @pytest.mark.parametrize("seed", range(150))
    def test_random_sequences_agree_with_the_model(self, tmp_runs, monkeypatch, seed):
        rng = random.Random(seed)
        run_id = f"run-shadow-{seed}"
        _persist_pending(run_id)
        log = _log_path(tmp_runs, run_id)
        pre_approval = log.read_bytes()
        model = {"approved": False, "key": None, "draft": None, "record": "none"}
        for _ in range(rng.randint(2, 9)):
            if rng.random() < 0.2:
                action = rng.choice(["confirm", "abandon"])
                should_work = (
                    model["approved"] and model["record"] == "intent"
                    if action == "confirm"
                    else (not model["approved"]) and model["record"] == "intent"
                )
                try:
                    if action == "confirm":
                        _confirm(tmp_runs, run_id)
                        model["record"] = "committed"
                    else:
                        _abandon(tmp_runs, run_id)
                        model["record"] = "closed"
                    assert should_work, (seed, action)
                except ApprovalRecoveryRefusedError:
                    assert not should_work, (seed, action)
                continue
            key, draft = rng.choice(["k1", "k2"]), rng.choice(["d1", "d2"])
            fault = rng.choice(self.FAULTS) if not model["approved"] and model["record"] != "intent" else "none"
            expected = self._expected(model, key, draft, fault)
            with monkeypatch.context() as patched:
                self._apply(patched, tmp_runs, run_id, fault)
                assert self._actual(run_id, key, draft) == expected, (seed, key, draft, fault)
            if fault == "append_vanish":
                log.write_bytes(pre_approval)  # the unsynced pages are lost
            status = approval_status(run_id)["approval"]
            want = "unresolved" if model["record"] == "intent" else "committed" if model["approved"] else "none"
            assert status == want, (seed, status, want, model)
            assert _approved_count(run_id) == (1 if model["approved"] else 0), (seed, model)


# ---------------------------------------------------------------------------
# 10. Concurrency across processes
# ---------------------------------------------------------------------------
def _race_worker(data_dir, run_id, key, queue):
    event_store.DATA_DIR = Path(data_dir)
    try:
        result = _commit(run_id, key=key)
        queue.put(("ok", result.replayed))
    except ApprovalAlreadyCommittedError:
        queue.put(("already", None))
    except Exception as exc:  # pragma: no cover
        queue.put((type(exc).__name__, str(exc)))


class TestConcurrency:
    def test_two_processes_with_different_keys_commit_exactly_once(self, tmp_runs):
        run_id = "run-race"
        _persist_pending(run_id)
        ctx = multiprocessing.get_context("spawn")
        queue = ctx.Queue()
        children = [
            ctx.Process(target=_race_worker, args=(str(tmp_runs.parent), run_id, key, queue))
            for key in ("race-a", "race-b")
        ]
        for child in children:
            child.start()
        for child in children:
            child.join(60)
            assert child.exitcode == 0
        results = sorted(str(queue.get(timeout=5)) for _ in children)
        assert results == ["('already', None)", "('ok', False)"]
        assert _approved_count(run_id) == 1
        assert approval_status(run_id)["approval"] == "committed"


# ---------------------------------------------------------------------------
# 11. Corruption fuzz of the sidecar (independent oracle, seeded, simulated)
# ---------------------------------------------------------------------------
class TestSidecarCorruptionFuzz:
    """No corrupted record may ever turn into a confirmation.

    Oracle (independent of the implementation's parser): a call may succeed as a
    confirmed replay only if the corrupted bytes still parse as JSON AND carry the
    original state/hash fields; every other outcome must be a refusal, and the run
    log bytes must never change. Mutations are applied to the file on disk, so this
    simulates silent corruption of the sidecar, not any physical fault.
    """

    def _mutate(self, rng, data: bytes) -> bytes:
        kind = rng.choice(["flip", "truncate", "insert", "delete", "swap_state", "random"])
        arr = bytearray(data)
        if kind == "flip" and arr:
            arr[rng.randrange(len(arr))] ^= 1 << rng.randrange(8)
        elif kind == "truncate" and arr:
            arr = arr[: rng.randrange(len(arr))]
        elif kind == "insert":
            arr[rng.randrange(len(arr) + 1) : 0] = bytes(rng.randrange(256) for _ in range(rng.randint(1, 4)))
        elif kind == "delete" and arr:
            i = rng.randrange(len(arr))
            del arr[i : i + rng.randint(1, 6)]
        elif kind == "swap_state":
            arr = bytearray(bytes(arr).replace(b'"committed"', b'"intent"')) if b'"committed"' in arr else bytearray(bytes(arr).replace(b'"intent"', b'"committed"'))
        else:
            arr = bytearray(rng.randrange(256) for _ in range(rng.randint(0, 200)))
        return bytes(arr)

    @pytest.mark.parametrize("start", ["committed", "intent"])
    @pytest.mark.parametrize("seed", range(40))
    def test_corrupted_record_never_confirms(self, tmp_runs, monkeypatch, start, seed):
        rng = random.Random(f"{start}-{seed}")
        run_id = f"run-fuzz-{start}-{seed}"
        _persist_pending(run_id)
        if start == "committed":
            _commit(run_id)
        else:
            _fail_nth_record_replace(monkeypatch, 2, "unknown")
            with pytest.raises(ApprovalUnresolvedError):
                _commit(run_id)
            monkeypatch.undo()
            monkeypatch.setattr("app.event_store.DATA_DIR", tmp_runs.parent)
        record_file = _record_path(tmp_runs, run_id)
        original = json.loads(record_file.read_bytes())
        log_before = _log_path(tmp_runs, run_id).read_bytes()
        for _ in range(8):
            record_file.write_bytes(self._mutate(rng, record_file.read_bytes() if rng.random() < 0.3 else json.dumps(original, separators=(",", ":"), sort_keys=True).encode() + b"\n"))
            try:
                result = _commit(run_id)
                outcome = ("success", result.durability)
            except (ApprovalUnresolvedError, ApprovalAuditConflictError):
                outcome = ("refused", None)
            assert _log_path(tmp_runs, run_id).read_bytes() == log_before
            if outcome[0] == "success":
                try:
                    parsed = json.loads(record_file.read_bytes())
                except ValueError:
                    pytest.fail("confirmed on a record that does not parse")
                assert outcome[1] == "confirmed"
                assert parsed.get("state") == "committed"
                for name in ("key_sha256", "request_sha256", "approved_line_sha256"):
                    assert parsed.get(name) == original[name]


@pytest.mark.parametrize("with_event", [False, True])
def test_successor_oversized_record_blocks_replacement(tmp_runs, monkeypatch, with_event):
    run = "run-large"
    setup = _open_attempt_with_event if with_event else _open_attempt_without_event
    setup(tmp_runs, monkeypatch, run)
    record = _record_path(tmp_runs, run)
    original = b"x" * 8193
    record.write_bytes(original)
    status = inspect_approval(run)
    assert status["record_sha256"] is None
    assert status["confirm_refusal"] == status["abandon_refusal"] == "record_unreadable"
    with pytest.raises(ApprovalRecoveryRefusedError, match="record_unreadable"):
        if with_event:
            _confirm(tmp_runs, run)
        else:
            _abandon(tmp_runs, run, record_sha256="absent")
    assert record.read_bytes() == original
    assert not list(tmp_runs.glob("*.prior-*"))


def test_successor_existing_line_bytes_bind_confirmation(tmp_runs):
    run = "run-whitespace"
    _persist_pending(run)
    _commit(run)
    log = _log_path(tmp_runs, run)
    prefix, last, empty = log.read_bytes().rsplit(b"\n", 2)
    assert empty == b""
    old = hashlib.sha256(last).hexdigest()
    raw = b" " + last
    log.write_bytes(prefix + b"\n" + raw + b"\n")
    digest = hashlib.sha256(raw).hexdigest()
    assert inspect_approval(run)["last_line_sha256"] == digest
    assert approval_status(run)["approval"] == "unsafe_history"
    with pytest.raises(ApprovalRecoveryRefusedError, match="line_sha256_mismatch"):
        _confirm(tmp_runs, run, line_sha256=old)
    result = _confirm(tmp_runs, run, line_sha256=digest)
    assert result["resolution"]["binding"] == "operator_hash"
    assert _commit(run).durability == "operator_attested"


@pytest.mark.parametrize("fault", ["file", "directory"])
def test_successor_failed_quarantine_blocks_reuse(tmp_runs, monkeypatch, fault):
    run = "run-prior"
    _open_attempt_without_event(tmp_runs, monkeypatch, run)
    record = _record_path(tmp_runs, run)
    original = record.read_bytes()
    real_sync = os.fsync

    def fail_sync(fd):
        directory = stat.S_ISDIR(os.fstat(fd).st_mode)
        if directory == (fault == "directory"):
            raise OSError("injected quarantine sync failure")
        real_sync(fd)

    with monkeypatch.context() as m:
        m.setattr(os, "fsync", fail_sync)
        with pytest.raises(event_store.EventPersistenceError):
            _abandon(tmp_runs, run)
    assert record.read_bytes() == original
    prior, = tmp_runs.glob("*.prior-*")
    assert prior.read_bytes() == original
    with pytest.raises(event_store.EventPersistenceError):
        _abandon(tmp_runs, run)
    assert record.read_bytes() == original


def test_successor_same_request_attempt_binding(tmp_runs, monkeypatch):
    monkeypatch.setattr("app.approval._utc_timestamp", lambda: "2026-01-01T00:00:00Z")
    run = "run-attempts"
    before = _open_attempt_without_event(tmp_runs, monkeypatch, run)
    record = _record_path(tmp_runs, run)
    first = record.read_bytes()
    a = inspect_approval(run)["record_sha256"]
    _abandon(tmp_runs, run, record_sha256=a)
    log = _log_path(tmp_runs, run)
    with monkeypatch.context() as m:
        _fail_log_fsync(m, log)
        with pytest.raises(ApprovalUnresolvedError):
            _commit(run)
    second = record.read_bytes()
    b = inspect_approval(run)["record_sha256"]
    assert a != b
    first_record, second_record = json.loads(first), json.loads(second)
    for field in ("key_sha256", "request_sha256", "approved_line_sha256", "created"):
        assert first_record[field] == second_record[field]
    assert first_record["op"] != second_record["op"]
    assert second_record["history"][-1]["op"] == first_record["op"]

    def inventory():
        return {p.name: p.read_bytes() for p in tmp_runs.iterdir() if p.is_file()}
    observed = inventory()
    with pytest.raises(ApprovalRecoveryRefusedError, match="approved_event_present"):
        _abandon(tmp_runs, run, record_sha256=b)
    assert inventory() == observed
    log.write_bytes(before)  # simulate loss of the unsynced event, retaining attempt B
    observed = inventory()
    with pytest.raises(ApprovalRecoveryRefusedError, match="record_changed"):
        _abandon(tmp_runs, run, record_sha256=a)
    assert inventory() == observed
    closed = _abandon(tmp_runs, run, record_sha256=b)
    assert closed["closed_as"] == "abandoned"
    assert {p.read_bytes() for p in tmp_runs.glob("*.prior-*")} == {first, second}
    assert log.read_bytes() == before

def test_successor_failed_intent_write_cannot_close_unreadable_record(tmp_runs, monkeypatch):
    run = "run-read-fault"
    _persist_pending(run)
    record = _record_path(tmp_runs, run)
    original = b"x" * 8193
    calls = []

    def interrupted_publish(log, data):
        calls.append(data)
        if len(calls) == 1:
            record.write_bytes(original)
            raise event_store.EventPersistenceError("unknown", OSError("injected"))
        pytest.fail("attempted to overwrite an unreadable sidecar")

    monkeypatch.setattr(event_store.LockedRunLog, "replace_approval_record", interrupted_publish)
    with pytest.raises(ApprovalUnresolvedError, match="approval_record_unreadable"):
        _commit(run)
    assert record.read_bytes() == original
    assert len(calls) == 1

"""Golden contract between the approval backend and the frontend.

The responses below are produced by the real FastAPI application running in-process
(starlette TestClient: no socket, no listener) over real files, in each approval state.
Timestamps are scrubbed; everything else is compared byte for byte with the checked-in
file `frontend/src/test/approval-contract.json`, which the frontend tests load as their
server responses. A backend change that alters what the UI receives fails here until the
golden is regenerated and reviewed:

    UPDATE_GOLDENS=1 python -m pytest tests/test_approval_contract.py

Storage faults used to reach the states are SIMULATED at Python call boundaries.
"""

import json
import os
from pathlib import Path

import pytest

from app import event_store

from tests.test_approval_durability import (
    LEGACY_FIXTURE,
    REPO_ROOT,
    _commit,
    _confirm,
    _log_path,
    _open_attempt_with_event,
    _open_attempt_without_event,
    _persist_pending,
    read_events,
)

GOLDEN = REPO_ROOT / "frontend" / "src" / "test" / "approval-contract.json"
RUN = "run-contract"
BODY = {"draft_text": "Reviewed text.", "approved_by": "reviewer-1"}
SCRUBBED_TIME = "2026-01-01T00:00:00Z"


def _scrub(value):
    if isinstance(value, dict):
        return {k: (SCRUBBED_TIME if k == "timestamp" else _scrub(v)) for k, v in value.items()}
    if isinstance(value, list):
        return [_scrub(v) for v in value]
    return value


def _scenario_runs(tmp_path, monkeypatch, name, build):
    root = tmp_path / name
    runs = root / "runs"
    runs.mkdir(parents=True)
    monkeypatch.setattr(event_store, "DATA_DIR", root)
    build(runs)
    return runs


def _unsafe_mismatch(runs):
    _persist_pending(RUN)
    _commit(RUN)
    events = read_events(RUN)
    events[-1]["timestamp"] = "2026-02-02T00:00:00Z"
    _log_path(runs, RUN).write_bytes(
        b"".join(json.dumps(e, ensure_ascii=False, separators=(",", ":")).encode() + b"\n" for e in events)
    )


def test_backend_responses_match_the_frontend_contract(tmp_path, monkeypatch, client):
    builders = {
        "pending": lambda runs: _persist_pending(RUN),
        "committed": lambda runs: (_persist_pending(RUN), _commit(RUN)),
        "unresolved_with_event": lambda runs: _open_attempt_with_event(runs, monkeypatch, RUN),
        "unresolved_without_event": lambda runs: _open_attempt_without_event(runs, monkeypatch, RUN),
        "unverified_no_record": lambda runs: _log_path(runs, RUN).write_bytes(
            LEGACY_FIXTURE.read_bytes().replace(b"run-legacy", RUN.encode())
        ),
        "unsafe_mismatch": _unsafe_mismatch,
        "operator_attested": lambda runs: (
            _open_attempt_with_event(runs, monkeypatch, RUN),
            _confirm(runs, RUN),
        ),
    }
    produced = {}
    for name, build in builders.items():
        runs = _scenario_runs(tmp_path, monkeypatch, name, build)
        key = "legacy-key" if name == "unverified_no_record" else "key-1"
        got = client.get(f"/runs/{RUN}")
        replayed = client.get(f"/runs/{RUN}/replay")
        status = client.get(f"/runs/{RUN}/approval-status", headers={"Idempotency-Key": key})
        posted = client.post(f"/runs/{RUN}/approve", json=BODY, headers={"Idempotency-Key": key})
        produced[name] = _scrub(
            {
                "get": {"status_code": got.status_code, "body": got.json()},
                "replay": {"status_code": replayed.status_code, "body": replayed.json()},
                "approval_status": {"status_code": status.status_code, "body": status.json()},
                "post": {
                    "status_code": posted.status_code,
                    "body": posted.json(),
                    "approval_durability": posted.headers.get("Approval-Durability"),
                },
            }
        )
    text = json.dumps(produced, indent=1, sort_keys=True, ensure_ascii=True) + "\n"
    if os.environ.get("UPDATE_GOLDENS"):
        GOLDEN.write_text(text, encoding="utf-8")
    assert GOLDEN.exists(), "golden missing: run with UPDATE_GOLDENS=1 and review the diff"
    assert text == GOLDEN.read_text(encoding="utf-8"), (
        "the backend no longer produces the responses the frontend tests assume; "
        "regenerate with UPDATE_GOLDENS=1 and review `git diff frontend/src/test/`"
    )
    # The scenarios must actually differ in what a client can see.
    states = {n: produced[n]["get"]["body"].get("approval_state", {}).get("state") for n in produced}
    assert states["pending"] == "none" and states["committed"] == "committed"
    assert states["unresolved_with_event"] == "unresolved"
    assert states["unverified_no_record"] == "unverified" and states["unsafe_mismatch"] == "unsafe_history"
    assert produced["unresolved_with_event"]["get"]["body"]["status"] == "approved"  # the projection

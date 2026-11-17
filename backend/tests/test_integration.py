"""Two owned-backend GET checks; 19 paid/mutating tests always skipped.

Only DRW_INTEGRATION_OWNED_BACKEND=1 permits the fixture to create a child.
Collection never probes a service. No ambient URL or existing server is used.
"""

import json
import os
from pathlib import Path
import socket
import subprocess
import sys
import time

import httpx
import pytest

pytestmark = pytest.mark.skipif(
    os.environ.get("DRW_INTEGRATION_OWNED_BACKEND") != "1",
    reason="Integration requires explicit ownership: DRW_INTEGRATION_OWNED_BACKEND=1",
)

# Paid/mutating test bodies remain disabled and have no usable target.
BASE = None
TIMEOUT = 90.0


@pytest.fixture(scope="module")
def owned_backend():
    if os.environ.get("DRW_INTEGRATION_OWNED_BACKEND") != "1":
        pytest.skip("Owned backend is disabled")
    backend_dir = Path(__file__).resolve().parents[1]
    child_env = {
        "PATH": os.defpath,
        "PYTHONDONTWRITEBYTECODE": "1",
        "PYTHONNOUSERSITE": "1",
        "ANTHROPIC_API_KEY": "",
        "FRONTEND_URL": "http://127.0.0.1",
    }
    # Keep the OS-assigned socket open until teardown. A health response alone
    # never establishes ownership, and another process cannot take this port.
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as listener:
        listener.bind(("127.0.0.1", 0))
        listener.listen(128)
        base_url = f"http://127.0.0.1:{listener.getsockname()[1]}"
        process = subprocess.Popen(
            [sys.executable, "-B", "-m", "uvicorn", "app.main:app",
             "--fd", str(listener.fileno()), "--lifespan", "on",
             "--log-level", "warning"],
            cwd=backend_dir,
            env=child_env,
            pass_fds=(listener.fileno(),),
            stdin=subprocess.DEVNULL,
        )
        try:
            with httpx.Client(
                base_url=base_url, timeout=1.0,
                trust_env=False, follow_redirects=False,
            ) as client:
                deadline = time.monotonic() + 15.0
                while time.monotonic() < deadline:
                    if process.poll() is not None:
                        pytest.fail("Owned backend exited during startup")
                    try:
                        response = client.get("/health")
                        if response.status_code == 200:
                            break
                    except httpx.TransportError:
                        pass
                    time.sleep(0.05)
                else:
                    pytest.fail("Owned backend startup exceeded 15 seconds")
                if process.poll() is not None:
                    pytest.fail("Owned backend exited before tests")
                yield client
        finally:
            if process.poll() is None:
                process.terminate()
                try:
                    process.wait(timeout=5.0)
                except subprocess.TimeoutExpired:
                    process.kill()
                    process.wait(timeout=5.0)


def _load_expected(case_id: str) -> dict:
    path = Path(__file__).resolve().parent.parent.parent / "data" / "cases" / case_id / "expected.json"
    with open(path) as f:
        return json.load(f)


class TestIntegrationHarness:
    """GET-only checks against the socket owned by this fixture."""

    def test_health(self, owned_backend):
        r = owned_backend.get("/health")
        assert r.status_code == 200
        assert r.json() == {"status": "ok", "phase": "3"}

    def test_cases_list(self, owned_backend):
        r = owned_backend.get("/cases")
        assert r.status_code == 200
        ids = [c["case_id"] for c in r.json()]
        assert "case-001" in ids
        assert "case-002" in ids
        assert "case-003" in ids


@pytest.mark.skip(reason="Paid/mutating coverage disabled unconditionally")
class TestCase002LivePipeline:
    """case-002 live output matches expected.json + approve/replay arc."""

    @pytest.fixture(scope="class")
    def run_result(self):
        r = httpx.post(
            f"{BASE}/runs",
            json={"case_id": "case-002"},
            timeout=TIMEOUT,
        )
        assert r.status_code == 201, f"POST /runs failed: {r.status_code} {r.text}"
        return r.json()

    def test_status_approval_requested(self, run_result):
        assert run_result["status"] == "approval_requested"

    def test_action_type_matches_expected(self, run_result):
        expected = _load_expected("case-002")
        assert run_result["recommendation"]["action_type"] == expected["expected_action_type"]

    def test_missing_items_match_expected(self, run_result):
        expected = _load_expected("case-002")
        actual = run_result["findings"]["missing_items"]
        for item in expected["expected_missing_items"]:
            assert item in actual, f"Expected missing item '{item}' not found in {actual}"

    def test_confidence_above_minimum(self, run_result):
        expected = _load_expected("case-002")
        assert run_result["facts"]["confidence"] >= expected["expected_confidence_min"]

    def test_not_escalated(self, run_result):
        expected = _load_expected("case-002")
        assert run_result["findings"]["should_escalate"] == expected["expected_should_escalate"]

    def test_events_complete(self, run_result):
        event_types = [e["type"] for e in run_result["events"]]
        assert "run_started" in event_types
        assert "documents_loaded" in event_types
        assert "facts_extracted" in event_types
        assert "approval_requested" in event_types

    def test_approve_then_replay(self, run_result):
        run_id = run_result["run_id"]
        headers = {"Idempotency-Key": f"integration-{run_id}-case002"}

        # Approve
        r = httpx.post(
            f"{BASE}/runs/{run_id}/approve",
            json={"draft_text": "Integration test approved."},
            headers=headers,
            timeout=10.0,
        )
        assert r.status_code == 200
        approved = r.json()
        assert approved["status"] == "approved"
        assert approved["recommendation"]["draft_text"] == "Integration test approved."

        # Double-approve should 409
        r2 = httpx.post(
            f"{BASE}/runs/{run_id}/approve",
            json={},
            headers=headers,
            timeout=10.0,
        )
        assert r2.status_code == 409

        # Replay
        r3 = httpx.get(f"{BASE}/runs/{run_id}/replay", timeout=10.0)
        assert r3.status_code == 200
        replayed = r3.json()
        assert replayed["is_replay_response"] is True
        assert replayed["run_id"] == run_id


@pytest.mark.skip(reason="Paid/mutating coverage disabled unconditionally")
class TestCase001LiveApproval:
    """case-001 happy path — all docs present, high confidence, approve."""

    @pytest.fixture(scope="class")
    def run_result(self):
        r = httpx.post(
            f"{BASE}/runs",
            json={"case_id": "case-001"},
            timeout=TIMEOUT,
        )
        assert r.status_code == 201, f"POST /runs failed: {r.status_code} {r.text}"
        return r.json()

    def test_status_approval_requested(self, run_result):
        assert run_result["status"] == "approval_requested"

    def test_confidence_high(self, run_result):
        expected = _load_expected("case-001")
        assert run_result["facts"]["confidence"] >= expected["expected_confidence_min"]

    def test_action_type_approve(self, run_result):
        expected = _load_expected("case-001")
        assert run_result["recommendation"]["action_type"] == expected["expected_action_type"]

    def test_no_missing_items(self, run_result):
        expected = _load_expected("case-001")
        assert run_result["findings"]["missing_items"] == expected["expected_missing_items"]

    def test_not_escalated(self, run_result):
        assert run_result["findings"]["should_escalate"] is False

    def test_approve_then_verify(self, run_result):
        run_id = run_result["run_id"]
        headers = {"Idempotency-Key": f"integration-{run_id}-case001"}

        r = httpx.post(
            f"{BASE}/runs/{run_id}/approve",
            json={"draft_text": "Case-001 integration test approved."},
            headers=headers,
            timeout=10.0,
        )
        assert r.status_code == 200
        approved = r.json()
        assert approved["status"] == "approved"
        assert approved["recommendation"]["draft_text"] == "Case-001 integration test approved."

        # Double-approve should 409
        r2 = httpx.post(
            f"{BASE}/runs/{run_id}/approve",
            json={},
            headers=headers,
            timeout=10.0,
        )
        assert r2.status_code == 409


@pytest.mark.skip(reason="Paid/mutating coverage disabled unconditionally")
class TestCase003LiveEscalation:
    """case-003 escalation path and approve 409."""

    @pytest.fixture(scope="class")
    def run_result(self):
        r = httpx.post(
            f"{BASE}/runs",
            json={"case_id": "case-003"},
            timeout=TIMEOUT,
        )
        assert r.status_code == 201, f"POST /runs failed: {r.status_code} {r.text}"
        return r.json()

    def test_status_escalated(self, run_result):
        assert run_result["status"] == "escalated"

    def test_should_escalate_true(self, run_result):
        assert run_result["findings"]["should_escalate"] is True

    def test_recommendation_absent(self, run_result):
        assert run_result["recommendation"] is None

    def test_missing_items_match_expected(self, run_result):
        expected = _load_expected("case-003")
        actual = run_result["findings"]["missing_items"]
        for item in expected["expected_missing_items"]:
            assert item in actual, f"Expected '{item}' not in {actual}"

    def test_no_draft_or_approval_events(self, run_result):
        event_types = [e["type"] for e in run_result["events"]]
        assert "draft_generated" not in event_types
        assert "approval_requested" not in event_types

    def test_approve_returns_409(self, run_result):
        run_id = run_result["run_id"]
        r = httpx.post(
            f"{BASE}/runs/{run_id}/approve",
            json={},
            headers={"Idempotency-Key": f"integration-{run_id}-escalated"},
            timeout=10.0,
        )
        assert r.status_code == 409
        assert "escalated" in r.json()["detail"].lower()

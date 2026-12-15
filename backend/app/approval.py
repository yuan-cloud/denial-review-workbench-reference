import hashlib
import json
import re
import secrets
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Sequence

from pydantic import ValidationError

from app.event_store import (
    APPROVAL_RECORD_MAX_BYTES,
    EventPersistenceError,
    RunLogNotFoundError,
    encode_event_line,
    locked_run_log,
)
from app.replay import ReplayValidationError, replay_events
from app.schemas import (
    IDEMPOTENCY_VERSION,
    ApprovedIdempotencyMetadata,
    ApprovalStateInfo,
    Recommendation,
    RunStatus,
)



class ApprovalRunNotFoundError(LookupError):
    """No persisted or bootstrappable run exists."""


class ApprovalAuditConflictError(RuntimeError):
    """The existing audit history is not safe to approve."""

    def __init__(self, reason: str):
        self.reason = reason
        super().__init__(reason)


class ApprovalAlreadyCommittedError(RuntimeError):
    """A different approval is already authoritative."""

    def __init__(self, durability: str = "confirmed"):
        self.durability = durability
        super().__init__("approval already committed")


class ApprovalUnresolvedError(RuntimeError):
    """Durability of an approval is not established and no request can settle it.

    Raised for every key and every request while an intent is open, a record is
    unreadable or inconsistent, or a completion write failed. Only an operator
    who verified durability outside this process can resolve it.
    """

    def __init__(self, reason: str):
        self.reason = reason
        super().__init__(reason)


class ApprovalEscalatedError(RuntimeError):
    """The authoritative run projection requires escalation, not approval."""


class IdempotencyConflictError(RuntimeError):
    """An idempotency key was reused for a different request."""


class InvalidIdempotencyKeyError(ValueError):
    """An approval request omitted or malformed its idempotency key."""


@dataclass(frozen=True)
class ApprovalCommitResult:
    run: RunStatus
    replayed: bool
    # confirmed | operator_attested | unverified_no_record
    durability: str = "confirmed"


def _utc_timestamp() -> str:
    return datetime.now(UTC).isoformat().replace("+00:00", "Z")


def _validate_idempotency_key(key: str) -> None:
    if (
        not isinstance(key, str)
        or not 1 <= len(key) <= 128
        or any(ord(character) < 33 or ord(character) > 126 for character in key)
    ):
        raise InvalidIdempotencyKeyError


def _request_identity(
    run_id: str,
    draft_text: str | None,
    approved_by: str | None,
    idempotency_key: str,
) -> ApprovedIdempotencyMetadata:
    _validate_idempotency_key(idempotency_key)
    canonical_request = json.dumps(
        {
            "approved_by": approved_by,
            "draft_text": draft_text,
            "run_id": run_id,
            "version": IDEMPOTENCY_VERSION,
        },
        ensure_ascii=True,
        separators=(",", ":"),
        sort_keys=True,
    ).encode("ascii")
    return ApprovedIdempotencyMetadata(
        version=IDEMPOTENCY_VERSION,
        key_sha256=hashlib.sha256(idempotency_key.encode("ascii")).hexdigest(),
        request_sha256=hashlib.sha256(canonical_request).hexdigest(),
    )


def _strict_projection(run_id: str, events: Sequence[dict]) -> RunStatus:
    try:
        result = replay_events(run_id, events, strict=True)
    except ReplayValidationError as exc:
        raise ApprovalAuditConflictError(exc.reason) from exc
    if result is None:
        raise ApprovalAuditConflictError("empty_audit_log")
    return result


def _validated_pending_recommendation(
    run_id: str,
    events: Sequence[dict],
) -> tuple[RunStatus, Recommendation]:
    projection = _strict_projection(run_id, events)
    if projection.status == "escalated":
        raise ApprovalEscalatedError
    if projection.status != "approval_requested":
        raise ApprovalAuditConflictError("run_not_pending")
    if projection.findings is None or projection.findings.should_escalate:
        raise ApprovalAuditConflictError("run_not_approvable")
    if projection.recommendation is None:
        raise ApprovalAuditConflictError("missing_recommendation")
    return projection, projection.recommendation


def _validate_idempotency_metadata(
    payload: dict,
) -> ApprovedIdempotencyMetadata | None:
    if "idempotency" not in payload:
        return None
    metadata = payload["idempotency"]
    if not isinstance(metadata, dict):
        raise ApprovalAuditConflictError("invalid_approved_idempotency")
    try:
        return ApprovedIdempotencyMetadata.model_validate(metadata, strict=True)
    except ValidationError as exc:
        raise ApprovalAuditConflictError("invalid_approved_idempotency")


def _validate_committed_log(
    run_id: str,
    events: Sequence[dict],
) -> tuple[
    RunStatus,
    ApprovedIdempotencyMetadata | None,
    Recommendation,
    str | None,
]:
    projection = _strict_projection(run_id, events)
    if projection.status != "approved" or projection.recommendation is None:
        raise ApprovalAuditConflictError("invalid_approved_projection")

    _, pending_recommendation = _validated_pending_recommendation(
        run_id,
        events[:-1],
    )

    approved_payload = events[-1].get("payload")
    if not isinstance(approved_payload, dict):
        raise ApprovalAuditConflictError("invalid_approved_payload")
    final_recommendation = approved_payload.get("final_recommendation")
    if not isinstance(final_recommendation, dict):
        raise ApprovalAuditConflictError("invalid_approved_payload")
    try:
        authoritative = Recommendation.model_validate(final_recommendation)
    except ValidationError as exc:
        raise ApprovalAuditConflictError("invalid_approved_payload") from exc
    if authoritative != projection.recommendation:
        raise ApprovalAuditConflictError("invalid_approved_projection")

    if (
        authoritative.action_type != pending_recommendation.action_type
        or authoritative.rationale != pending_recommendation.rationale
    ):
        raise ApprovalAuditConflictError("invalid_approved_projection")

    stored_approved_by = approved_payload.get("approved_by")
    if "approved_by" in approved_payload and not isinstance(stored_approved_by, str):
        raise ApprovalAuditConflictError("invalid_approved_reviewer")

    return (
        projection,
        _validate_idempotency_metadata(approved_payload),
        pending_recommendation,
        stored_approved_by,
    )


def _normalized_bootstrap(
    run_id: str,
    events: Sequence[dict] | None,
) -> list[dict] | None:
    if events is None:
        return None
    projection, _ = _validated_pending_recommendation(run_id, events)
    return [event.model_dump(mode="json") for event in projection.events]


# ---------------------------------------------------------------------------
# Approval record (sidecar) -- one small file per run, replaced atomically.
#
# Lifecycle of an approval attempt (all under the exclusive run lock):
#   intent     written and synced BEFORE the approved event is appended
#   committed  written after the append and its sync succeeded
#   closed     the attempt ended without an approval: the writer proved nothing was
#              written (not_committed) or an operator abandoned it (abandoned)
# An attempt that is neither committed nor closed stays OPEN and blocks every approval
# request, whatever its key or body, until an operator resolves it (confirm or abandon).
# Every resolution is recorded; closed attempts are kept in `history`.
# ---------------------------------------------------------------------------
APPROVAL_RECORD_VERSION = 2
MAX_HISTORY = 8
EVIDENCE_KINDS = ("restart_observed", "independent_copy", "storage_verified", "other")
_HEX64 = re.compile(r"^[0-9a-f]{64}$")
_RECORD_TOP = frozenset(
    {
        "v", "state", "op", "key_sha256", "request_sha256", "approved_line_sha256",
        "created", "boot_id", "history", "history_dropped", "resolution",
        "closed_at", "closed_as",
    }
)
_RECORD_REQUIRED = frozenset({"v", "state", "op", "created", "boot_id", "history"})
_HISTORY_KEYS = frozenset(
    {
        "op", "key_sha256", "request_sha256", "approved_line_sha256", "created",
        "closed_at", "closed_as", "resolution",
    }
)


def _hex_or_none(value) -> bool:
    return value is None or (isinstance(value, str) and bool(_HEX64.fullmatch(value)))


def _valid_history_entry(entry) -> bool:
    return (
        isinstance(entry, dict)
        and set(entry) <= _HISTORY_KEYS
        and all(
            isinstance(entry.get(name), str) for name in ("op", "created", "closed_at")
        )
        and entry.get("closed_as") in ("not_committed", "abandoned")
        and all(
            _hex_or_none(entry.get(name))
            for name in ("key_sha256", "request_sha256", "approved_line_sha256")
        )
        and ("resolution" not in entry or isinstance(entry["resolution"], dict))
    )


def _valid_record(record) -> bool:
    if not isinstance(record, dict) or not _RECORD_REQUIRED <= set(record):
        return False
    if not set(record) <= _RECORD_TOP or record["v"] != APPROVAL_RECORD_VERSION:
        return False
    state = record["state"]
    if state not in ("intent", "committed", "closed"):
        return False
    if not isinstance(record["op"], str) or not isinstance(record["created"], str):
        return False
    if record["boot_id"] is not None and not isinstance(record["boot_id"], str):
        return False
    history = record["history"]
    if (
        not isinstance(history, list)
        or len(history) > MAX_HISTORY
        or not all(_valid_history_entry(entry) for entry in history)
    ):
        return False
    dropped = record.get("history_dropped", 0)
    if not isinstance(dropped, int) or isinstance(dropped, bool) or dropped < 0:
        return False
    if "resolution" in record and not isinstance(record["resolution"], dict):
        return False
    hashes = ("key_sha256", "request_sha256", "approved_line_sha256")
    if state == "closed":
        return (
            isinstance(record.get("closed_at"), str)
            and record.get("closed_as") in ("not_committed", "abandoned")
            and all(name in record and _hex_or_none(record[name]) for name in hashes)
        )
    return (
        "closed_at" not in record
        and "closed_as" not in record
        and all(isinstance(record.get(name), str) and _HEX64.fullmatch(record[name]) for name in hashes)
    )


@dataclass(frozen=True)
class LoadedRecord:
    state: str  # absent | intent | committed | closed | invalid
    data: dict | None
    raw: bytes | None

    @property
    def sha256(self) -> str | None:
        if self.raw is None:
            return "absent" if self.state == "absent" else None
        return hashlib.sha256(self.raw).hexdigest()


def _load_record(log) -> LoadedRecord:
    """Read and strictly parse the approval record."""
    status, raw = log.read_approval_record()
    if status == "absent":
        return LoadedRecord("absent", None, None)
    if status == "unreadable" or raw is None:
        return LoadedRecord("invalid", None, None)
    try:
        record = json.loads(raw)
    except (ValueError, UnicodeDecodeError):
        return LoadedRecord("invalid", None, raw)
    if not _valid_record(record):
        return LoadedRecord("invalid", None, raw)
    return LoadedRecord(record["state"], record, raw)


def _record_bytes(record: dict) -> bytes:
    if not _valid_record(record):
        raise EventPersistenceError("definitely_not_committed", ValueError("invalid_approval_record"))
    data = (
        json.dumps(record, ensure_ascii=True, separators=(",", ":"), sort_keys=True)
        .encode("ascii")
        + b"\n"
    )
    if len(data) > APPROVAL_RECORD_MAX_BYTES:
        raise EventPersistenceError("definitely_not_committed", ValueError("record_too_large"))
    return data


def _line_sha256(event: dict) -> str:
    return hashlib.sha256(encode_event_line(event)).hexdigest()


def _binding_ok(snapshot, record: dict) -> bool:
    """The record must name the approved event actually stored last."""
    events = snapshot.events
    if not events or events[-1].get("type") != "approved":
        return False
    last = events[-1]
    if snapshot.last_line_sha256 != record["approved_line_sha256"]:
        return False
    payload = last.get("payload")
    metadata = payload.get("idempotency") if isinstance(payload, dict) else None
    return (
        isinstance(metadata, dict)
        and metadata.get("key_sha256") == record["key_sha256"]
        and metadata.get("request_sha256") == record["request_sha256"]
    )


def _boot_id() -> str | None:
    """Identity of the running kernel boot, or None where it cannot be read.

    A changed boot is one prerequisite for restart evidence on a bound attempt.
    """
    try:
        with open("/proc/sys/kernel/random/boot_id", encoding="ascii") as stream:
            value = stream.read().strip()
        if value:
            return value
    except OSError:
        pass
    try:  # macOS
        import ctypes
        import ctypes.util

        libc = ctypes.CDLL(ctypes.util.find_library("c"))
        buffer = ctypes.create_string_buffer(64)
        size = ctypes.c_size_t(64)
        if libc.sysctlbyname(b"kern.bootsessionuuid", buffer, ctypes.byref(size), None, 0) == 0:
            return buffer.value.decode("ascii") or None
    except Exception:  # noqa: BLE001 - boot identity is best effort
        return None
    return None


@dataclass(frozen=True)
class ApprovalDurability:
    """What is known about one run's approval; "readable" is never "confirmed"."""

    state: str  # none | committed | unverified | unresolved | unsafe_history
    reason: str | None = None
    basis: str | None = None  # committed: automatic | operator_attested; unverified: no_record


def _state_info(durability: ApprovalDurability) -> ApprovalStateInfo:
    return ApprovalStateInfo(
        state=durability.state, reason=durability.reason, basis=durability.basis
    )


def _classify(
    run_id: str,
    snapshot,
    record: LoadedRecord,
    *,
    fresh: bool = False,
) -> ApprovalDurability:
    """The single source of truth for every surface (response, status, GET, replay, CLI)."""
    events = snapshot.events
    rs = record.state
    anomaly = (
        "malformed_audit_record"
        if snapshot.malformed_lines
        else "bootstrap_interrupted"
        if snapshot.byte_count > 0 and not events
        else None
    )
    if anomaly:
        if rs == "invalid":
            return ApprovalDurability("unresolved", "approval_record_unreadable")
        if rs == "intent":
            return ApprovalDurability("unresolved", "approval_unconfirmed")
        return ApprovalDurability("unsafe_history", anomaly)

    if not any(event.get("type") == "approved" for event in events):
        if not events and rs == "absent":
            # An empty log with no attempt record is an interrupted bootstrap, unless this
            # very call created the file.
            return (
                ApprovalDurability("none")
                if fresh
                else ApprovalDurability("unsafe_history", "bootstrap_interrupted")
            )
        if rs in ("absent", "closed"):
            return ApprovalDurability("none")
        if rs == "intent":
            return ApprovalDurability("unresolved", "approval_attempt_open")
        if rs == "invalid":
            return ApprovalDurability("unresolved", "approval_record_unreadable")
        return ApprovalDurability("unsafe_history", "committed_record_without_event")

    if rs == "invalid":
        return ApprovalDurability("unresolved", "approval_record_unreadable")
    if rs == "intent":
        return ApprovalDurability("unresolved", "approval_unconfirmed")
    if rs == "closed":
        return ApprovalDurability("unsafe_history", "approved_event_after_close")
    if rs == "absent":
        return ApprovalDurability("unverified", None, "no_record")
    try:
        _validate_committed_log(run_id, events)
    except ApprovalAuditConflictError as exc:
        return ApprovalDurability("unsafe_history", exc.reason)
    if record.data is None or not _binding_ok(snapshot, record.data):
        return ApprovalDurability("unsafe_history", "approval_record_mismatch")
    basis = "operator_attested" if "resolution" in record.data else "automatic"
    return ApprovalDurability("committed", None, basis)


def _durability_label(durability: ApprovalDurability) -> str:
    if durability.state == "committed":
        return "operator_attested" if durability.basis == "operator_attested" else "confirmed"
    return "unverified_no_record"


def _history_after(record: LoadedRecord) -> tuple[list[dict], int]:
    """History for the record that follows `record`; a closed attempt joins it."""
    if record.data is None:
        return [], 0
    history = list(record.data["history"])
    dropped = record.data.get("history_dropped", 0)
    if record.state == "closed":
        entry = {
            name: record.data[name]
            for name in (
                "op", "key_sha256", "request_sha256", "approved_line_sha256",
                "created", "closed_at", "closed_as",
            )
        }
        resolution = record.data.get("resolution")
        if isinstance(resolution, dict):
            entry["resolution"] = {
                name: resolution[name]
                for name in ("by", "evidence", "at")
                if isinstance(resolution.get(name), str)
            }
        history.append(entry)
    if len(history) > MAX_HISTORY:
        dropped += len(history) - MAX_HISTORY
        history = history[-MAX_HISTORY:]
    return history, dropped


def _intent_record(
    identity: ApprovedIdempotencyMetadata,
    approved_line_sha256: str,
    previous: LoadedRecord,
) -> dict:
    history, dropped = _history_after(previous)
    record = {
        "v": APPROVAL_RECORD_VERSION,
        "state": "intent",
        "op": secrets.token_hex(16),
        "key_sha256": identity.key_sha256,
        "request_sha256": identity.request_sha256,
        "approved_line_sha256": approved_line_sha256,
        "created": _utc_timestamp(),
        "boot_id": _boot_id(),
        "history": history,
    }
    if dropped:
        record["history_dropped"] = dropped
    return record


def _close_own_attempt(log, intent: dict) -> None:
    """The writer proved nothing was appended: record the attempt as closed.

    If this write fails the intent stays open, which is the conservative state.
    """
    closed = {**intent, "state": "closed", "closed_at": _utc_timestamp(), "closed_as": "not_committed"}
    try:
        log.replace_approval_record(_record_bytes(closed))
    except EventPersistenceError as exc:
        raise ApprovalUnresolvedError("approval_attempt_open") from exc


def _fail_after_intent_write(log, intent: dict, previous: LoadedRecord, exc: EventPersistenceError) -> Exception:
    """The intent write raised. The log was never touched; say what the record shows now."""
    status, raw = log.read_approval_record()
    if status == "unreadable":
        return ApprovalUnresolvedError("approval_record_unreadable")
    if raw == previous.raw:
        return EventPersistenceError("definitely_not_committed", exc)
    if raw != _record_bytes(intent):
        return ApprovalUnresolvedError("approval_record_unreadable")
    try:
        _close_own_attempt(log, intent)
    except ApprovalUnresolvedError as unresolved:
        return unresolved
    return EventPersistenceError("definitely_not_committed", exc)


def commit_approval(
    run_id: str,
    *,
    draft_text: str | None,
    approved_by: str | None,
    idempotency_key: str,
    bootstrap_events: Sequence[dict] | None = None,
) -> ApprovalCommitResult:
    """Validate and commit one authoritative approval under one lock.

    Protocol: (1) write and sync an intent record naming the exact approved line;
    (2) append the approved event and sync it; (3) replace the record with committed.
    The writer closes its own attempt only when it can prove nothing was appended.
    Any other failure or crash leaves the attempt open: every later request is then
    refused as unresolved until an operator resolves it, because no later sync or read
    can establish what an earlier failed sync left behind.
    """
    request_identity = _request_identity(
        run_id,
        draft_text,
        approved_by,
        idempotency_key,
    )
    bootstrap = _normalized_bootstrap(run_id, bootstrap_events)

    try:
        with locked_run_log(run_id, create=bootstrap is not None) as log:
            snapshot = log.snapshot()
            record = _load_record(log)
            durability = _classify(run_id, snapshot, record, fresh=log.created)
            if durability.state == "unresolved":
                raise ApprovalUnresolvedError(durability.reason or "approval_unconfirmed")
            if durability.state == "unsafe_history":
                raise ApprovalAuditConflictError(durability.reason or "unsafe_history")

            disk_events = snapshot.events
            if durability.state in ("committed", "unverified"):
                label = _durability_label(durability)
                (
                    projection,
                    stored_identity,
                    pending_recommendation,
                    stored_approved_by,
                ) = _validate_committed_log(run_id, disk_events)
                if (
                    stored_identity is not None
                    and stored_identity.key_sha256 == request_identity.key_sha256
                ):
                    if stored_identity.request_sha256 != request_identity.request_sha256:
                        raise IdempotencyConflictError
                    expected_recommendation = pending_recommendation.model_copy(
                        update={
                            "draft_text": (
                                draft_text
                                if draft_text is not None
                                else pending_recommendation.draft_text
                            )
                        }
                    )
                    if (
                        projection.recommendation != expected_recommendation
                        or stored_approved_by != approved_by
                    ):
                        raise ApprovalAuditConflictError(
                            "approved_result_does_not_match_request"
                        )
                    # No fsync here: a later sync success cannot confirm bytes whose
                    # earlier sync failed. Durability is what the record says.
                    return ApprovalCommitResult(
                        run=projection.model_copy(
                            update={
                                "is_replay_response": False,
                                "approval_state": _state_info(durability),
                            }
                        ),
                        replayed=True,
                        durability=label,
                    )
                raise ApprovalAlreadyCommittedError(label)

            if disk_events:
                pending_events = disk_events
            else:
                if bootstrap is None:
                    raise ApprovalRunNotFoundError
                pending_events = bootstrap

            _, recommendation = _validated_pending_recommendation(
                run_id,
                pending_events,
            )
            final_recommendation = recommendation.model_copy(
                update={
                    "draft_text": (
                        draft_text
                        if draft_text is not None
                        else recommendation.draft_text
                    )
                }
            )
            approved_payload: dict = {
                "final_recommendation": final_recommendation.model_dump(),
                "idempotency": request_identity.model_dump(),
            }
            if approved_by is not None:
                approved_payload["approved_by"] = approved_by

            approved_event = {
                "type": "approved",
                "timestamp": _utc_timestamp(),
                "payload": approved_payload,
            }
            candidate_events = [*pending_events, approved_event]
            candidate, _, _, _ = _validate_committed_log(run_id, candidate_events)

            events_to_append = (
                [*pending_events, approved_event]
                if not disk_events
                else [approved_event]
            )
            intent = _intent_record(request_identity, _line_sha256(approved_event), record)
            intent_bytes = _record_bytes(intent)
            committed_bytes = _record_bytes({**intent, "state": "committed"})
            # (1) Intent first. The run log has not been touched yet.
            try:
                log.replace_approval_record(intent_bytes)
            except EventPersistenceError as exc:
                raise _fail_after_intent_write(log, intent, record, exc) from exc
            # (2) The risky step. An unknown outcome is never retried or "reconfirmed".
            try:
                log.append_events(events_to_append)
            except EventPersistenceError as exc:
                if exc.outcome == "definitely_not_committed":
                    _close_own_attempt(log, intent)
                    raise
                raise ApprovalUnresolvedError("sync_failed_after_write") from exc
            # (3) Completion record. The approval is durable if (2) returned, but the
            # record that says so is not; until it is, the attempt stays open.
            try:
                log.replace_approval_record(committed_bytes)
            except EventPersistenceError as exc:
                raise ApprovalUnresolvedError("completion_record_failed") from exc
            return ApprovalCommitResult(
                run=candidate.model_copy(
                    update={
                        "is_replay_response": False,
                        "approval_state": ApprovalStateInfo(
                            state="committed", basis="automatic"
                        ),
                    }
                ),
                replayed=False,
                durability="confirmed",
            )
    except RunLogNotFoundError as exc:
        raise ApprovalRunNotFoundError from exc


def read_run_projection(run_id: str) -> RunStatus | None:
    """Replay projection plus the approval state, both from ONE locked read.

    Reading them under separate locks could show an approval that an operator action or a
    commit changed in between; one lock makes the pair a consistent snapshot.
    """
    try:
        with locked_run_log(run_id, create=False, exclusive=False) as log:
            snapshot = log.snapshot()
            record = _load_record(log)
    except RunLogNotFoundError:
        return None
    durability = _classify(run_id, snapshot, record)
    result = replay_events(run_id, snapshot.events)
    if result is None:
        return None
    return result.model_copy(update={"approval_state": _state_info(durability)})


def approval_status(run_id: str, idempotency_key: str | None = None) -> dict:
    """Read-only durability state of a run's approval for one optional key."""
    key_sha = None
    if idempotency_key is not None:
        _validate_idempotency_key(idempotency_key)
        key_sha = hashlib.sha256(idempotency_key.encode("ascii")).hexdigest()
    try:
        with locked_run_log(run_id, create=False, exclusive=False) as log:
            snapshot = log.snapshot()
            record = _load_record(log)
    except RunLogNotFoundError as exc:
        raise ApprovalRunNotFoundError from exc
    durability = _classify(run_id, snapshot, record)
    status = {
        "run_id": run_id,
        "approval": durability.state,
        "reason": durability.reason,
        "basis": durability.basis,
        "key_matches": None,
    }
    if key_sha is not None and record.data is not None and record.state != "closed":
        status["key_matches"] = record.data["key_sha256"] == key_sha
    return status


# ---------------------------------------------------------------------------
# Operator recovery. The application cannot verify durability; these commands
# record what an operator verified, bound to exact bytes, and never edit the log.
# ---------------------------------------------------------------------------
class ApprovalRecoveryRefusedError(RuntimeError):
    """The operator action does not apply to this state."""

    def __init__(self, state: str, reason: str | None):
        self.state = state
        self.reason = reason
        super().__init__(f"{state}:{reason}")


def _confirm_refusal(run_id: str, snapshot, record: LoadedRecord, durability) -> str | None:
    """Why `confirm` cannot apply (None when it can). Shared by inspect and confirm."""
    if record.sha256 is None:
        return "record_unreadable"
    applicable = (
        durability.state == "unresolved"
        and durability.reason in ("approval_unconfirmed", "approval_record_unreadable")
    ) or (
        durability.state == "unsafe_history"
        and durability.reason == "approval_record_mismatch"
    )
    if not applicable:
        return "not_applicable"
    if snapshot.malformed_lines or not snapshot.events:
        return "log_not_parseable"
    try:
        _, metadata, _, _ = _validate_committed_log(run_id, snapshot.events)
    except ApprovalAuditConflictError as exc:
        return f"log_invalid:{exc.reason}"
    if metadata is None:
        return "approved_event_lacks_idempotency_metadata"
    return None


def _abandon_refusal(snapshot, record, durability) -> str | None:
    if record.sha256 is None:
        return "record_unreadable"
    """Why `abandon` cannot apply (None when it can). Shared by inspect and abandon."""
    if snapshot.malformed_lines or (snapshot.byte_count > 0 and not snapshot.events):
        return "log_not_parseable"
    if any(event.get("type") == "approved" for event in snapshot.events):
        return "approved_event_present"
    applicable = (
        durability.state == "unresolved"
        and durability.reason in ("approval_attempt_open", "approval_record_unreadable")
    ) or (
        durability.state == "unsafe_history"
        and durability.reason in ("bootstrap_interrupted", "committed_record_without_event")
    )
    return None if applicable else "not_applicable"


def inspect_approval(run_id: str) -> dict:
    """Return current state, refusal reasons and digests for incident-specific inspection."""
    try:
        with locked_run_log(run_id, create=False, exclusive=False) as log:
            snapshot = log.snapshot()
            record = _load_record(log)
    except RunLogNotFoundError as exc:
        raise ApprovalRunNotFoundError from exc
    durability = _classify(run_id, snapshot, record)
    last = snapshot.events[-1] if snapshot.events else None
    data = record.data or {}
    return {
        "run_id": run_id,
        "approval": durability.state,
        "reason": durability.reason,
        "basis": durability.basis,
        "record_state": record.state,
        "record_sha256": record.sha256,
        "record_op": data.get("op"),
        "record_boot_id": data.get("boot_id"),
        "current_boot_id": _boot_id(),
        "record_history_entries": len(data.get("history", [])),
        "log_bytes": snapshot.byte_count,
        "log_events": len(snapshot.events),
        "log_malformed_lines": len(snapshot.malformed_lines),
        "last_event_type": last.get("type") if last else None,
        "last_line_sha256": snapshot.last_line_sha256,
        "approved_event_present": any(e.get("type") == "approved" for e in snapshot.events),
        "confirm_refusal": _confirm_refusal(run_id, snapshot, record, durability),
        "abandon_refusal": _abandon_refusal(snapshot, record, durability),
    }


def _check_operator_input(evidence: str, note: str) -> str:
    if evidence not in EVIDENCE_KINDS:
        raise ValueError("evidence must be one of: " + ", ".join(EVIDENCE_KINDS))
    if not isinstance(note, str) or not 1 <= len(note.strip()) <= 200:
        raise ValueError("a note of 1-200 characters is required")
    return note.strip()


def _publish_recovery(log, candidate: dict, prior: bytes | None, state: str) -> None:
    if prior is not None:
        candidate["resolution"]["quarantined_as"] = log.approval_quarantine_name(prior)
    try:
        encoded = _record_bytes(candidate)
    except EventPersistenceError as exc:
        raise ApprovalRecoveryRefusedError(state, str(exc.cause)) from exc
    if prior is not None:
        log.quarantine_approval_record(prior)
    log.replace_approval_record(encoded)


def confirm_unresolved_approval(
    run_id: str, *, line_sha256: str, evidence: str, note: str
) -> dict:
    """Operator attestation that the stored approved event is durable.

    Bound to the exact bytes of the last log line (`line_sha256`, which the operator takes
    from an independent source), never edits the log, and records evidence kind, boot
    identity and predecessor digest when available. Restart evidence requires a matching
    attempt record and distinct known boots. The basis is operator_attested.
    """
    note = _check_operator_input(evidence, note)
    if not isinstance(line_sha256, str) or not _HEX64.fullmatch(line_sha256):
        raise ValueError("line_sha256 must be 64 lowercase hex characters")
    try:
        with locked_run_log(run_id, create=False) as log:
            snapshot = log.snapshot()
            record = _load_record(log)
            durability = _classify(run_id, snapshot, record)
            refusal = _confirm_refusal(run_id, snapshot, record, durability)
            if refusal is not None:
                raise ApprovalRecoveryRefusedError(durability.state, refusal)
            if snapshot.last_line_sha256 != line_sha256:
                raise ApprovalRecoveryRefusedError(durability.state, "line_sha256_mismatch")
            boot_now = _boot_id()
            data = {}
            if record.state in ("intent", "committed") and _binding_ok(snapshot, record.data):
                data = record.data
            boot_then = data.get("boot_id")
            if evidence == "restart_observed":
                if boot_then is None or boot_now is None:
                    raise ApprovalRecoveryRefusedError(durability.state, "boot_identity_unavailable")
                if boot_then == boot_now:
                    raise ApprovalRecoveryRefusedError(durability.state, "boot_unchanged")
            binding = "record" if data else "operator_hash"
            metadata = _validate_committed_log(run_id, snapshot.events)[1]
            resolution = {
                "by": "operator",
                "evidence": evidence,
                "note": note,
                "at": _utc_timestamp(),
                "binding": binding,
                "line_sha256": line_sha256,
                "boot_id_at_attempt": boot_then,
                "boot_id_at_resolution": boot_now,
                "replaced_record_sha256": record.sha256,
            }
            resolved = {
                "v": APPROVAL_RECORD_VERSION,
                "state": "committed",
                "op": data.get("op") or secrets.token_hex(16),
                "key_sha256": metadata.key_sha256,
                "request_sha256": metadata.request_sha256,
                "approved_line_sha256": line_sha256,
                "created": data.get("created") or _utc_timestamp(),
                "boot_id": boot_then,
                "history": list(data.get("history", [])),
                "resolution": resolution,
            }
            if data.get("history_dropped"):
                resolved["history_dropped"] = data["history_dropped"]
            _publish_recovery(log, resolved, None if data else record.raw, durability.state)
            return resolved
    except RunLogNotFoundError as exc:
        raise ApprovalRunNotFoundError from exc


def abandon_unresolved_attempt(
    run_id: str, *, record_sha256: str, evidence: str, note: str
) -> dict:
    """Operator closes an attempt whose approved event is provably absent from the log.

    Requires eligible readable history without an approved event and the inspected
    record digest or genuine absence. Captured prior record bytes are preserved.
    """
    note = _check_operator_input(evidence, note)
    if record_sha256 != "absent" and not _HEX64.fullmatch(record_sha256):
        raise ValueError("record_sha256 must be 64 lowercase hex characters or 'absent'")
    try:
        with locked_run_log(run_id, create=False) as log:
            snapshot = log.snapshot()
            record = _load_record(log)
            durability = _classify(run_id, snapshot, record)
            refusal = _abandon_refusal(snapshot, record, durability)
            if refusal is not None:
                raise ApprovalRecoveryRefusedError(durability.state, refusal)
            if record.sha256 != record_sha256:
                raise ApprovalRecoveryRefusedError(durability.state, "record_changed")
            resolution = {
                "by": "operator",
                "evidence": evidence,
                "note": note,
                "at": _utc_timestamp(),
                "replaced_record_sha256": record.sha256,
            }
            data = record.data or {}
            history, dropped = (
                ([*data.get("history", [])], data.get("history_dropped", 0))
                if record.data is not None
                else ([], 0)
            )
            closed = {
                "v": APPROVAL_RECORD_VERSION,
                "state": "closed",
                "op": data.get("op") or secrets.token_hex(16),
                "key_sha256": data.get("key_sha256"),
                "request_sha256": data.get("request_sha256"),
                "approved_line_sha256": data.get("approved_line_sha256"),
                "created": data.get("created") or _utc_timestamp(),
                "boot_id": data.get("boot_id"),
                "history": history,
                "closed_at": _utc_timestamp(),
                "closed_as": "abandoned",
                "resolution": resolution,
            }
            if dropped:
                closed["history_dropped"] = dropped
            _publish_recovery(log, closed, record.raw, durability.state)
            return closed
    except RunLogNotFoundError as exc:
        raise ApprovalRunNotFoundError from exc

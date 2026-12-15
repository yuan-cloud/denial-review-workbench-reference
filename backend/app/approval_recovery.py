"""Operator tool for an approval whose durability the application could not establish.

    python -m app.approval_recovery status  RUN_ID [--data-dir DIR]
    python -m app.approval_recovery confirm RUN_ID --line-sha256 HEX --evidence KIND \
        --note TEXT [--data-dir DIR]
    python -m app.approval_recovery abandon RUN_ID --record-sha256 HEX|absent \
        --evidence KIND --note TEXT [--data-dir DIR]

`status` reports current state, refusal reasons and binding digests without changing the run.
A null refusal leaves action-specific evidence, identity and authorization checks outstanding.

`confirm` attests to the exact final approved event. Supply an independently supported
line digest and verify the intended run, case and operation. Restart evidence additionally
requires a matching attempt record and distinct known boot identities. The application
records the operator's judgment; it does not verify the whole history cryptographically.

`abandon` requires eligible readable history without an approved event and the exact
current record digest (or genuine absence). Neither operation edits the run log.
A bound confirmation can record the predecessor digest without a separate copy.
When captured predecessor bytes are quarantined, the resolution names their file.
Preserve refused or uncertain evidence. See docs/production-readiness.md for recovery limits.
"""

import argparse
import json
import re
import sys
from pathlib import Path

from app import event_store
from app.approval import (
    EVIDENCE_KINDS,
    ApprovalRecoveryRefusedError,
    ApprovalRunNotFoundError,
    abandon_unresolved_attempt,
    confirm_unresolved_approval,
    inspect_approval,
)
from app.event_store import EventPersistenceError

_RUN_ID = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$")


def _emit(payload: dict, code: int) -> int:
    print(json.dumps(payload, sort_keys=True))
    return code


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m app.approval_recovery")
    commands = parser.add_subparsers(dest="command", required=True)
    for name in ("status", "confirm", "abandon"):
        sub = commands.add_parser(name)
        sub.add_argument("run_id")
        sub.add_argument("--data-dir", type=Path, default=None)
        if name != "status":
            sub.add_argument("--evidence", required=True, choices=EVIDENCE_KINDS)
            sub.add_argument("--note", required=True)
        if name == "confirm":
            sub.add_argument("--line-sha256", required=True)
        if name == "abandon":
            sub.add_argument("--record-sha256", required=True)
    args = parser.parse_args(argv)

    if not _RUN_ID.fullmatch(args.run_id):
        return _emit({"error": "invalid_run_id"}, 2)
    if args.data_dir is not None:
        event_store.DATA_DIR = args.data_dir

    try:
        if args.command == "status":
            return _emit(inspect_approval(args.run_id), 0)
        if args.command == "confirm":
            result = confirm_unresolved_approval(
                args.run_id,
                line_sha256=args.line_sha256,
                evidence=args.evidence,
                note=args.note,
            )
        else:
            result = abandon_unresolved_attempt(
                args.run_id,
                record_sha256=args.record_sha256,
                evidence=args.evidence,
                note=args.note,
            )
        return _emit({args.command: "recorded", "op": result["op"], "state": result["state"]}, 0)
    except ApprovalRunNotFoundError:
        return _emit({"error": "run_not_found"}, 2)
    except ApprovalRecoveryRefusedError as exc:
        return _emit({"error": "refused", "state": exc.state, "reason": exc.reason}, 2)
    except ValueError as exc:
        return _emit({"error": "invalid_argument", "detail": str(exc)}, 2)
    except EventPersistenceError as exc:
        return _emit({"error": "persistence_failed", "outcome": exc.outcome}, 3)


if __name__ == "__main__":
    sys.exit(main())

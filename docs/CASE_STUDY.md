# Case study: source-linked review and durable approval

The engineering problem is to preserve the relationship between a case packet, a proposed next action and a reviewer's final text. A polished draft alone does not explain which documents were available, which policy excerpts were selected, or what changed at approval. This prototype puts those elements beside one another and records workflow events for later reconstruction.

Three fictional cases illustrate the workflow. The [quickstart](quickstart.md) opens the three read-only examples; live provider calls and approval belong to the optional local operator workflow.

## How the system evolved

The initial path was a thin end-to-end loop: load a fictional packet, extract structured facts, retrieve matching facility-policy sections, draft an action and ask a human to approve. Once that loop existed, the important work moved to failure boundaries: how to make an approval idempotent, how to keep persisted evidence authoritative over in-memory state, what a partial disk write means, and whether a replay can run without changing the case or calling a model.

The repository keeps those engineering decisions in **code, regression tests and synthetic fixtures**. The sections below link each one to its implementation and tests.

## Evidence and source citations

The sample combines a denial letter, an authorization request and clinical notes with structured facts and gap findings. An evidence reference is a document identifier and a quoted string. [DocumentPanel](../frontend/src/components/DocumentPanel.tsx) requires an exact, nonempty quote match in the **read-only sample**. A missing quote is reported instead of highlighted. Only the **optional local operator** view falls back to a case-insensitive search while preserving source casing. The preview also supports keyboard navigation and reports whether the quote was located.

This connection helps a reviewer inspect a claim. It does not validate the inference: a quote may be present while the accompanying conclusion is unsupported. [Pipeline prompts](../backend/app/pipeline.py) request verbatim quotations, but the backend schema checks their shape rather than proving entailment or verifying every quote against its document. Reviewers must still read the underlying material.

The saved case-002 response is a presentation snapshot. Its top-level documents and rationale differ from some nested event payloads. Its two stored policy entries do not appear verbatim in the [Facility A policy](../data/policies/facility-a.md). Their editing history is unknown. The preview deliberately displays the top-level fields; it is not an audit replay. [Data lineage](data-lineage.md) describes these distinctions and the seven synthetic events returned by the server.

## When a quotation is insufficient

In case 001, the authorization request reports a physician order dated April 8 as attached. The packet contains the request but does not include the order or give the requested service date. A reviewer can verify what the request says and still cannot establish the interval. In case 002, the clinical notes explicitly say they were outside the window. In case 003, the letter lists two denial reasons and directs conflicting cases to compliance review. The saved findings flag this case for escalation.

The [challenge verifier](../frontend/src/evidence-challenges.ts) binds each authored answer to its case, facility, document and policy text, expected references and case state. A changed packet can still contain the original quotation. If verification fails, the browser withholds the judgment. A verified packet with insufficient evidence can legitimately yield **Not established**.

## A bounded pipeline

[run_pipeline](../backend/app/pipeline.py) loads the recognized case Markdown files, extracts facts, retrieves policy text, analyzes gaps and conditionally drafts a next action. The normal path invokes three model stages; escalation invokes two and suppresses drafting. These are application-stage counts, not a guarantee about SDK transport retries or billed requests.

[Policy retrieval](../backend/app/policy_search.py) is keyword-based. It selects the facility's Markdown policy, splits it at section headings and scores sections by substring matches against words longer than three characters from the extracted facts. It returns up to three matched sections; with no matches it falls back to the first two sections. A missing policy yields an empty list. There is no embedding index, learned ranker, authoritative payer-policy service or completeness guarantee.

The pipeline canonicalizes a few missing-document phrases and filters items using document substring checks. These heuristics can reduce inconsistent labels but can also miss negation, context or unfamiliar wording. Prompts request escalation for incomplete or conflicting evidence and confidence below 0.70. The branching code follows the returned `should_escalate` flag; it does not independently enforce a clinical risk threshold from the confidence number.

The provider adapter currently selects `claude-sonnet-4-6`. Schema validation and normalized action labels constrain output structure, not truth. Pipeline tests use substituted responses; those tests do not measure model quality.

## Synthetic evidence-request experiment

On December 5, 2026, an experiment separate from the workbench asked which evidence a reviewer should request from 12 fictional packets. A deterministic checklist read each packet for a signed order and checked the progress note against the policy's age rule. The model (`gpt-6.2-sol`) received the same packets. The inputs, answer key and scoring rules were frozen before the run. A pass required the correct action and route, the exact set of documents to request, and full quotations from the supporting records and policy with their source IDs.

The checklist and the model each scored 12/12, with zero missed or unnecessary requests and zero unsupported citations. In one packet, a signed order and a progress note were present, but the policy left the allowable note age unspecified. Both methods asked for policy clarification and requested no additional documents. The model showed no accuracy gain on these 12 packets.

Each of the 12 distinct API requests produced one response. The meters recorded 6,269 input tokens and 2,006 output tokens. At the run's token rates, the total was $0.032598, exactly matching the provider's cost export for that project and day.

## Model output and human authority

A successful non-escalated run ends at `approval_requested`. The model can propose `approve_or_proceed` as an action label, but that label is not a human approval. The local reviewer may edit the draft before approving. Escalated runs have no recommendation and cannot be approved through the approval path.

[commit_approval](../backend/app/approval.py) reconstructs authoritative state under a lock and checks that it is safe and pending. A new `approved` event contains the final recommendation, optional reviewer label and hashed idempotency metadata. The optional `approved_by` string is caller-supplied: there is no authenticated reviewer identity or role-based authorization. The approval records a workflow choice; the application does not send an appeal, contact a payer or execute clinical action.

An `Idempotency-Key` is required. The same key with the same request can return the committed result with `Idempotency-Replayed: true`; a changed request under that key, or a different key after approval, receives a conflict. The key identifies a request, not an authenticated reviewer.

## Locking, persistence and ambiguous outcomes

[The event store](../backend/app/event_store.py) combines a per-path thread lock with a bounded OS file lock. Under that lock, approval validates the existing event sequence, checks for malformed audit records and records intent before appending the decision and publishing the commit record. The append path handles short writes, flushes the file with `fsync`, and synchronizes the containing directory. Newly created run directories are also synchronized through their parents.

A failed append can leave the approval readable while its attempt remains open. A second request cannot resolve that uncertainty. If the response is lost, preserve the original key and request and consult approval status for current evidence. Status alone never authorizes resubmission. The [structured approval POST error](architecture.md#approval-and-persistence) distinguishes an identical retry (`same_key`), a status read (`status`), operator inspection (`operator`) and a request that must not be retried (`never`). Run creation has no equivalent idempotency contract; repeating it can create another run and repeat provider work.

This is local-file coordination, not a transactional database or distributed consensus. The log is not signed or tamper-evident; a party with filesystem access can modify it. Locks and synchronization do not establish backup quality, storage-device durability, network-filesystem correctness or recovery procedures. [Production boundaries](production-readiness.md) retain those gaps.

## Persisted-log precedence and replay

When a persisted log exists, [GET run handling](../backend/app/main.py) reconstructs it before considering in-memory state. A reconstruction error does not silently fall back to a potentially stale cache. Without a log, startup-seeded mock state can be served from memory. Startup seeds are snapshots, not recovered operational history.

[Replay](../backend/app/replay.py) reads events and projects them without calling a model or writing new events. An approved event supplies the final recommendation. A separate approval record supplies the evidence for durability. Both are read under one lock; a legacy event without a record remains unverified. Replay response metadata is not persisted as domain state. The explicit replay route marks the response as replay; a normal GET reconstructed from disk clears that response flag.

Read-only replay skips malformed JSONL records through the event reader, then validates the remaining records and payloads. Approval takes a stricter route: it inspects malformed-line information and enforces complete supported event sequences. Consequently, displaying a partial reconstruction does not certify that the history is safe to approve. [Approval](../backend/tests/test_approval.py), [replay](../backend/tests/test_replay.py) and [route tests](../backend/tests/test_routes.py) exercise these boundaries.

## Public sample versus local operations

The default frontend shows three read-only cases. Cases 001 and 003 use bundled fixtures. `GET /demo-fallback/case-002` reads the checked-in fixture as a full `RunStatus`, including documents and all seven synthetic events. The frontend's `getSavedSample` validates required display fields and returns a projection for rendering. Omitted UI fields are still present in the network response.

The preview neither starts a model run nor approves or replays persisted history. Enabling the operator UI exposes operational controls locally, but the backend routes exist independently of that switch. The [Caddy fixture](../backend/tests/fixtures/caddy/README.md) illustrates a public edge denying the whole `/runs*` prefix. Its acceptance tests do not prove current production routing, TLS or authentication.

## What the evidence establishes

The [verification report](verification.md) records checks of workflow behavior and failure handling. For the three-case preview, see the [December 2 local browser checks and December 5 CI runs](verification.md#three-case-preview). [Production boundaries](production-readiness.md) covers access control, model evaluation and operational requirements.

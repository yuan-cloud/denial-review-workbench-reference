# Synthetic data lineage

The data consists of three fictional denial-review cases and two example policies. It illustrates display and workflow behavior; it is not patient data, a de-identified clinical corpus, authoritative payer policy or an accuracy benchmark.

## Included material

| Material | Role and limitation |
| --- | --- |
| Three case packets | Each has a denial letter, authorization request and notes in Markdown. These are input examples, not records from a clinical system. |
| `meta.json` | Supplies queue titles, summaries, facility identifiers and expected path labels. |
| `expected.json` | Supplies scenario expectations for tests, including confidence minima. Those numbers are test expectations, not measured accuracy. |
| `mock_run.json` | Supplies fixed startup snapshots for each case. Seeding them into memory does not create persisted audit history. |
| [Saved case-002 snapshot](../data/cases/case-002/saved_demo_run.json) | Supplies the read-only case-002 preview. Its bytes match the [case-002 mock snapshot](../data/cases/case-002/mock_run.json). |
| [Facility A](../data/policies/facility-a.md) and [Facility B](../data/policies/facility-b.md) | Fictional Markdown policy examples used by keyword retrieval. They carry no claim of payer authority or current clinical guidance. |

Case-001 illustrates an approval-oriented path, case-002 missing documentation, and case-003 conflicting denial rationale and escalation. These scenarios do not cover the range of real denial review.

Cases 001 and 003 use the display fixtures bundled in `frontend/src/case-001.preview.json` and `frontend/src/case-003.preview.json`. Each challenge judgment is authored for the supplied fictional packet.

## What the saved case-002 preview exposes

The case-002 snapshot identifies `run-case-002-mock`, `case-002` and `facility-a`, with an `approval_requested` status. It contains three documents, policy excerpts, facts, findings, a recommendation and seven synthetic events: `run_started`, `documents_loaded`, `facts_extracted`, `policy_retrieved`, `analysis_completed`, `draft_generated` and `approval_requested`.

The preview displays the policy text stored in the snapshot. Opening it does not run policy retrieval. Neither case-002 policy entry appears verbatim in the checked-in Facility A Markdown. Their exact origin and editing history are unverified. All three case-002 document references match the quoted words in their named documents.

The events use fixed demonstration timestamps on 2026-04-11. A date inside the fictional notes describes the scenario; it is not evidence of an actual patient encounter. The confidence value 0.86 is precomputed fixture content and must not be presented as measured accuracy.

`GET /demo-fallback/case-002` validates and returns the complete file as `RunStatus`. The frontend validates required display values and projects the top-level documents, policy, facts, findings and recommendation. It omits run metadata and event history from the preview interface, but the browser still receives them. Review the full response, including nested payloads, when assessing exposure.

Top-level document text includes wording absent from some nested `documents_loaded` payloads; the top-level recommendation rationale is also longer than the nested draft rationale. The preview displays the top-level fields, so reconstructing the nested events would not reproduce that snapshot exactly. These synthetic events describe an example sequence; they are not evidence of a live model run or human approval.

[Architecture](architecture.md) explains the separate preview and replay paths. [Verification](verification.md) records the executed checks.

# Denial Review Workbench

Trace a proposed response to an insurance denial back to the words in the case file. Open one of three fictional cases, inspect a finding, then judge what its source actually establishes.

[Run the examples locally](docs/quickstart.md) · [Engineering case study](docs/CASE_STUDY.md) · [Architecture](docs/architecture.md) · [Verification](docs/verification.md)

The last verified hosted version offers a saved preview for case 002 only. Run this version locally to try all three Evidence Challenges.

![Case 002 shows the claim that the notes meet a 30-day window, the original sentence saying “outside,” and feedback explaining the contradiction.](docs/screenshots/public-case-002-source-evidence-desktop.png)

*Local Chromium capture, December 2, 2026. The three-case frontend ran against an isolated backend using the checked-in fictional data.*

## Follow a case

| Case | What the packet establishes |
| --- | --- |
| 001 · Payer authorization | The letter records authorization. Human workbench review is pending. The order is dated, but the requested service date is absent, so the 30-day interval cannot be verified. |
| 002 · Missing documentation | No signed physician order was on file at submission. The notes say they were last updated on 02/10/2026, outside the 30-day window. The example proposes asking for the signed order and more recent notes. |
| 003 · Escalation | The denial gives conflicting reasons and a required assessment is overdue. The letter and sample policy call for compliance review. The saved case has no appeal draft. |

Choose **Explore sample** on case 002, then **Try evidence challenge**. Does the packet support the claim that the notes meet the 30-day window? Choose **Supported**, **Contradicted** or **Not established**. **Inspect authentic source** takes you to the exact sentence. **Return to citation** brings you back to the control you used.

Each case has one authored judgment. If the browser cannot verify the loaded packet, the exercise offers no judgment. Case 002 also offers an ungraded quotation with one word changed. Choose **Inspect original wording** to compare it with the notes. Answering adds no application request after the sample loads.

![At phone width, case 003 explains the conflicting denial reasons, the overdue assessment and why no appeal draft was generated.](docs/screenshots/public-case-003-escalation-mobile.png)

*Case 003 on a 390-pixel-wide local Chromium viewport, December 2, 2026.*

## Preview and operator workflow

The default preview uses saved fictional data and requires no provider key. Cases 001 and 003 ship with the frontend. Case 002 loads a saved snapshot from the backend. Its displayed 86% confidence is a fixture value with no measured or calibrated accuracy behind it.

The optional local operator workflow uses FastAPI, React and a local JSONL event log. It can call a model to extract facts, analyze gaps and conditionally draft a next step. A human can edit the final draft text before approval. The server validates the pending history under a lock and refuses approval after escalation. Replay reconstructs a view from recorded events without calling the model or appending events.

Use fictional material only and keep the unauthenticated backend on loopback. The reviewer name is caller-supplied. This prototype has no clinical validation. The [data lineage](docs/data-lineage.md) and [production boundaries](docs/production-readiness.md) explain the limits.

## License

No open-source or reuse license has been granted for this source. Redistribution or derivative use requires separate permission from the maintainer. Third-party dependencies retain their own licenses.

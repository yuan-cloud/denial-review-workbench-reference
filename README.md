# Denial Review Workbench

**Trace a proposed decision back to its evidence.**

Denial Review Workbench is a synthetic-data prototype for reviewing an insurance authorization denial. It places the denial letter, authorization request and clinical notes beside extracted facts, missing documentation and a proposed next action, so that a recommendation can be inspected before a person accepts it.

**[Run the saved example locally](docs/quickstart.md)** · **[Explore the architecture](docs/architecture.md)** · **[Read the engineering case study](docs/CASE_STUDY.md)** · **[See verification evidence](docs/verification.md)**

![A fictional case review with a highlighted source quotation, extracted facts, missing documentation, and an example next action.](docs/screenshots/public-case-002-source-evidence-desktop.png)

*Case 002 in a local production-mode frontend build, rendered with an in-memory synthetic API fixture. This is an actual browser screenshot, not a capture of the hosted site.*

## Follow the evidence

The included case queue contains three fictional scenarios. Only **case-002** has a saved, read-only preview.

1. Open **Explore sample** on case-002, a denial for missing supporting documentation.
2. Inspect three source documents alongside extracted facts and two missing-document findings.
3. Select an evidence citation to focus its document and highlight the matching words. Read the proposed request for missing documents alongside its rationale.

In sample mode, a citation must match a nonempty quotation exactly. If it cannot be found, the interface reports the absence rather than highlighting a substitute. A highlighted quotation makes a claim easier to inspect; it does not establish that the conclusion is correct.

![A case queue with three fictional scenarios and one available saved preview.](docs/screenshots/public-synthetic-queue-desktop.png)

*The case queue in the same local build. Case-001 and case-003 are listed but have no saved preview.*

**What this demonstrates:** document-to-finding traceability and a reviewable example action. It does **not** execute a model, approve a case, or replay a persisted audit log. The displayed **86% confidence** belongs to the fixture; it is not measured or calibrated accuracy. [See the synthetic data lineage](docs/data-lineage.md).

## Architecture: preview and operator workflow

The default preview reads a saved synthetic snapshot. A separate, optional **local operator workflow** implements model-assisted analysis, conditional drafting, human approval, and reconstruction from recorded events.

```mermaid
flowchart LR
    A["Fictional case packet"] --> B["Saved case-002 snapshot"]
    B --> C["Read-only evidence inspection"]
    D["Optional local operator run"] --> E["Extract facts, retrieve policy, analyze gaps"]
    E --> F{"Escalate?"}
    F -->|Yes| G["No draft or approval"]
    F -->|No| H["Draft pending human review"]
    H --> I["Human-approved final text"]
    D -.-> J[("Append-only JSONL events")]
    I --> J
    J --> K["Read-only replay"]
```

The application uses **FastAPI/Pydantic**, **React/TypeScript/Vite**, and local **JSONL** event storage. The optional pipeline retrieves policy passages by keywords, not embeddings or an authoritative payer-policy service. It can invoke a model provider; the default preview never does.

### Engineering decisions worth examining

| Design concern | Implementation and tests |
| --- | --- |
| Inspect each claim against source text | [Document panel](frontend/src/components/DocumentPanel.tsx) · [panel tests](frontend/src/components/DocumentPanel.test.tsx) · [preview tests](frontend/src/pages/SyntheticPreviewPage.test.tsx) |
| Keep draft suggestions separate from approval | [Pipeline](backend/app/pipeline.py) · [approval guards](backend/app/approval.py) |
| Make approval retries idempotent and reject conflicting requests | [Approval logic](backend/app/approval.py) · [regression tests](backend/tests/test_approval.py) |
| Handle concurrent writes and uncertain persistence outcomes | [Locked event store](backend/app/event_store.py) · [persistence tests](backend/tests/test_approval.py) · [route tests](backend/tests/test_routes.py) |
| Reconstruct recorded runs without another model call | [Read-only replay](backend/app/replay.py) · [replay tests](backend/tests/test_replay.py) |
| Keep privileged controls out of the public frontend build | [Build guard](frontend/check-public-build.ts) · [guard tests](frontend/src/test/publicBuild.test.ts) |

See the [engineering case study](docs/CASE_STUDY.md) for the design choices, failure paths, and their limitations.

## Run and verify

The [local sample quickstart](docs/quickstart.md) describes the prerequisites and two loopback-only development processes. It uses the checked-in fictional case data and requires no provider API key. The repository also includes backend tests, frontend component tests, TypeScript checking, a guarded public build, a constrained browser smoke test, and a GitHub Actions workflow.

Evidence, with the date of each check:

- **GitHub CI for this repository (November 17):** [run 44128792850](https://github.com/yuan-cloud/denial-review-workbench-reference/actions/runs/44128792850) ran the checked-in workflow on this repository's first commit, `97a5c3f`, after a push to `main`. All five jobs completed successfully. This records that those jobs ran and passed on that commit; it does not cover the hosted site or the limits listed below.
- **Earlier GitHub CI (November 11):** before this repository existed, the same workflow ran in a separate, non-public repository on a predecessor snapshot of this source, and all five jobs passed, including a Chromium run of the walkthrough above against a local backend at desktop and mobile widths. The first commit here differs from that snapshot only in Markdown documentation. That run did not execute in this repository and cannot be linked; the test counts in the [verification records](docs/verification.md) come from it.
- **Local quickstart check (November 13):** on one Linux machine, both development servers started on loopback, the documented GET routes responded, and a headless Chromium walkthrough of case-002 passed at desktop and mobile widths. The check reused dependencies that were already installed and ran the backend on port 18000 instead of the documented 8000. A fresh installation and the exact port-8000 commands were not tested.
- **Screenshots on this page:** captured from a local production-mode build with an in-memory fixture. They are not images of the hosted site.
- **Hosted site:** `workbench.yuanliu.dev` has **not** been verified to serve the frontend in this repository. A hosted release requires its own signed-out browser verification.

[Verification records](docs/verification.md) list each result and what it does not establish.

## Boundaries

All case packets, policies, and saved results are fictional. This is **not a clinical decision tool** and must not be used with real patient information. The backend has no user authentication or authorization, including when only the read-only preview is in use; a frontend mode flag is not access control. Keep it on loopback. Local event logs are not tamper-evident, and no backup or recovery process has been proven. See [production boundaries](docs/production-readiness.md).

## License

No open-source or reuse license has been granted for this source. It is available on GitHub for inspection; redistribution or derivative use requires separate permission. Direct permission requests to the repository maintainer. Third-party dependencies remain subject to their own licenses.

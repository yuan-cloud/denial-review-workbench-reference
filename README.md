# Denial Review Workbench

**AI can draft. Evidence decides what holds up.**

Reviewing an insurance denial requires more than a convincing answer. Reviewers need to inspect the evidence behind findings, identify what is missing, and retain control over the final decision.

Denial Review Workbench supports that work with source-linked findings, compliance escalation, human approval, and a replayable event history.

[Hosted sample](https://workbench.yuanliu.dev/) · [Run locally](docs/quickstart.md) · [Screenshot gallery](docs/screenshots/)

In the hosted sample, you can explore three fictional cases in a read-only preview ([hosted verification](docs/verification.md#hosted-sample)). Model-assisted review, approval and replay run only in the [local operator workflow](#architecture). The screenshots below were captured locally on December 17, 2026, using the public build.

Engineering deep dive: [When two approvals arrive together](#when-two-approvals-arrive-together).

![Fictional case 002. The reader selected “Not established” for the 30-day claim. The revealed recorded judgment is “Contradicted.” Below the challenge, two findings are marked Missing. In Clinical Notes, “Progress notes last updated 02/10/2026, outside 30-day window.” is highlighted.](docs/screenshots/public-case-002-source-evidence-desktop.png)

*Fictional case 002, rendered from the public build: an evidence challenge above the extracted facts, gap analysis and example draft, with the source documents and the highlighted citation on the right.* [Full-size image](docs/screenshots/public-case-002-source-evidence-desktop.png) · [Screenshot gallery](docs/screenshots/)

## Would you ask for newer notes?

In fictional case 002, Example Health Plan denied authorization for a skilled nursing visit. Its [denial letter](data/cases/case-002/denial-letter.md) asks for a signed physician order and progress notes within 30 days.

Changing a single word in the notes reverses the meaning.

**[Original, from Clinical Notes](data/cases/case-002/notes.md#L3)**<br>
Progress notes last updated 02/10/2026, **outside** 30-day window.

**Edited for this example** (one word changed)<br>
Progress notes last updated 02/10/2026, **within** 30-day window.

![The Clinical Notes card in the workbench. The sentence “Progress notes last updated 02/10/2026, outside 30-day window.” is highlighted above a Return to citation button.](docs/screenshots/public-case-002-clinical-notes-detail.png)

*Following the citation highlights the original sentence. [More of this case](#case-002-in-the-workbench)*

**Yes.** The [saved draft](data/cases/case-002/saved_demo_run.json#L63-L66) asks for “the most recent progress notes dated within 30 days” and the signed physician order, which the notes say is not on file. The altered quotation could lead a reviewer to miss the need for newer notes.

The citation establishes what the notes say, not whether the claimed interval is correct. The letter asks only for notes “within 30 days”. A [saved policy excerpt](data/cases/case-002/saved_demo_run.json#L24-L27) of unverified origin adds “of service”. The [authorization request](data/cases/case-002/auth-request.md) gives no service date, so the interval cannot be recalculated. The workbench draws the same line: “A quotation shows what a record says. What a record says is evidence, not proof that it is true.”

Follow the [local quickstart](docs/quickstart.md) to install dependencies and open all three saved cases. No model API key is needed.

## Architecture

<p align="center"><img src="docs/architecture/source-to-decision.svg" width="472" alt="A highlighted passage in a source document is cited by a finding, and a dashed line leads from the finding back to that passage. The finding then goes to a person, who makes the decision."></p>

<p align="center"><img src="docs/architecture/review-paths.svg" width="472" alt="A saved finding leads through its citation to a passage. A new local analysis can flag escalation and block both drafting and approval. Without a flag, the model drafts and a human can edit and approve. A local run logs its events whether or not it escalates."></p>

**Inspect a saved case.** Follow a citation to its source passage. The interface also identifies unmatched citations, leaving the interpretation to the reviewer. Saved cases display existing results without new model calls, policy retrieval, approval writes or log replay. For case 002, the findings, draft and policy excerpts on screen were saved with the case. The excerpts do not appear word for word in the fictional [Facility A example policy](data/policies/facility-a.md#L5-L8), and their origin is unverified ([data lineage](docs/data-lineage.md)).

**Review a new local run.** The local operator workflow requires the optional operator controls and a configured model provider. The model extracts facts, keyword search retrieves policy excerpts, and the model checks for gaps. If the analysis flags the case for compliance review, the backend blocks drafting and approval; saved case 003 illustrates that gate. Otherwise the model drafts a response that a human can edit and approve. Tests verify enforcement of the escalation gate, not detection accuracy on new cases. Pipeline events and any approval are appended to a local log, one JSON event per line. Replay reconstructs events from the log and reads the approval record to show what is known about durability. It makes no model call or write. Recovery is a separate operator task. Approval requires no additional model call. [Pipeline branch](https://github.com/yuan-cloud/denial-review-workbench-reference/blob/9e3ce5aaed54d639cb14a089edfb0e7c51ff06e0/backend/app/pipeline.py#L240-L256) · [Approval gate](backend/app/approval.py) · [Architecture notes](docs/architecture.md)

**Stack and status**

| Part | Details |
| --- | --- |
| Backend | Python 3.13, FastAPI and Pydantic. Each run's log is a JSON Lines file guarded by an advisory file lock. |
| Frontend | React 18, TypeScript and Vite 5, tested with Vitest. Bun installs packages and runs scripts; Node.js is also required for the documented setup ([prerequisites](docs/quickstart.md#prerequisites)). |
| Model | Optional, through one Anthropic adapter, currently `claude-sonnet-4-6`. Saved cases need no model and no API key. |
| Platform | POSIX, one machine, one backend worker. Native Windows Python is not supported. |
| Status | A reference project with fictional data, not production software. It has no reuse license ([source use](#source-use)). |

## Security, data and review boundaries

The three case packets and two example policies were written for this demonstration and contain no patient records. Use fictional records only. [Data lineage](docs/data-lineage.md)

- **What the CI scan covers.** The workflow searches selected source and fixture files for four configured sensitive terms. Images, Git history and other paths and file types are out of scope, so a clean result does not rule out identifiers or secrets. [Scan scope and failure handling](https://github.com/yuan-cloud/denial-review-workbench-reference/blob/9e3ce5aaed54d639cb14a089edfb0e7c51ff06e0/.github/workflows/ci.yml#L79-L98)
- **What the browser sees.** The browser receives the full fictional case-002 snapshot, including fields the UI does not show. A build flag hides the operator controls but does not protect the backend routes. The saved case-002 response includes a confidence value of 0.86. The local sample hides it because its calibration has not been established. The workbench has not been clinically validated.
- **What the public build refuses.** The guarded public build requires `VITE_API_BASE=/` for same-origin requests and fails if `VITE_OPERATOR_UI` is set at all, even to an empty value. The frontend test suite checks the guard and exercises the guarded bundle at a different origin with simulated GET responses. CI also runs the ordinary frontend build. [Build guard](frontend/check-public-build.ts) · [Regression test](frontend/src/test/publicOrigin.test.ts)
- **Who can act.** The API has no authentication, so keep it on loopback and run one backend worker. The reviewer name is supplied by the caller and is not authenticated. Approval records a local decision and sends nothing to a payer. Anyone with sufficient filesystem access can alter the log. [Production boundaries](docs/production-readiness.md)
- **The hosted sample.** It serves the compiled interface with fixed responses for the case list and case 002, and has no Python backend, so there are no model calls, analysis, approval or replay. On December 19, 2026, the canonical URL was moved to a deployment built with the same-origin change; no HTTP or browser check of the public site after that move is recorded. [Hosted verification](docs/verification.md#hosted-sample) lists the December 9 hosted checks, the December 19 pre-promotion checks and the local checks, with what each leaves unverified. The [November 10 Caddy observation](docs/verification.md#additional-source-checks-and-a-dated-routing-observation) describes the earlier host.

## Case 002 in the workbench

*Explore sample* on case 002 opens the saved case. *Try evidence challenge* shows a prewritten claim, “The progress notes meet the sample’s 30-day window.” It asks whether the case supports the claim, contradicts it or does not establish it. *Inspect authentic source* moves to Clinical Notes and highlights the cited sentence, and *Return to citation* takes you back to the control you used. The panel also shows the edited sentence from the top of this page and asks whether it matches the source; that comparison is ungraded. [Challenge definitions](frontend/src/evidence-challenges.ts) · [Source and return test](frontend/src/pages/SyntheticPreviewPage.test.tsx#L513-L536)

![Case 002 evidence challenge. The reader selected “Not established.” The revealed recorded judgment is “Contradicted” because the notes say they fall outside the 30-day window. The reader chose “Does not match” for the ungraded quotation comparison.](docs/screenshots/public-case-002-evidence-challenge.png)

*The reader selected “Not established,” then revealed the recorded judgment, “Contradicted.”* [Full-page original](docs/screenshots/public-case-002-source-evidence-desktop.png)

Select *Show recorded judgment* to see the sample’s answer and explanation. The notes explicitly say they fall outside the window. The packet gives no service date, so you cannot recalculate the interval. The judgment reflects the fictional record. It is not a clinical determination.

## Cases 001 and 003

In the local implementation, cases 001 and 003 are bundled with the frontend; the queue and saved case 002 load from the backend.

**001 · Can you verify the interval?** Not every case in the queue is a denial: here the payer’s letter approves the request. The authorization request reports an April 8 order attached. The order itself and the requested service date are absent from the packet, so the interval cannot be verified. Human review in the workbench is still pending.

**003 · Why stop before drafting?** The denial letter gives two reasons and calls for compliance review if they conflict. The packet does not establish that the reasons contradict each other. The saved findings flag the case for compliance review. No appeal draft was generated. The clinical notes report an overdue assessment under a 60-day criterion they attribute to the payer. No payer document in the packet states that criterion.

<p align="center"><img src="docs/screenshots/public-case-003-escalation-mobile.png" width="300" alt="Fictional case 003 on a phone. The case was escalated for compliance review. No appeal draft was generated. The packet does not establish whether this was an authorization decision or a claim decision."></p>

*Case 003 on mobile. The denial letter gives two reasons, but the packet does not show that they contradict each other.* [Full-size image (390 × 844)](docs/screenshots/public-case-003-escalation-mobile.png)

## When two approvals arrive together

Approval changes the recorded state of a review. Three situations test its correctness: concurrent requests, uncertain write durability, and malformed event history.

<p align="center"><img src="docs/architecture/two-approvals-one-record.svg" width="472" alt="Two requests contend for the same run lock. On the successful path the first records intent, appends and syncs the approval, then records the commit. The second finds one confirmed approval. An identical request with the same key gets the original result. A changed request or a different key gets a conflict."></p>

*Successful concurrent requests through the [approval function](backend/app/approval.py) and its [HTTP route](backend/app/main.py).*

**Two requests arrive concurrently.** One writer holds the run lock from validation through recording the commit. It saves the intent before appending the approval. In the [two-process tests](backend/tests/test_approval.py), an identical request with the same key gets the original result after the first commit. A different key is refused, which the API reports as HTTP 409. Both races leave exactly one approval event. The application still assumes one backend worker.

**An approval is readable after a write failure.** A readable event can coexist with an open approval attempt. The API reports the uncertainty and the editor blocks another approval. If the response was lost, keep the original key and request and read the approval status. Status alone does not authorize another POST. Only a structured approval error directing a same-key retry permits resubmitting the identical request. An unresolved attempt needs operator evidence. An older approval with no record remains unverified. [Durability tests](backend/tests/test_approval_durability.py) · [API and editor contract](backend/tests/test_approval_contract.py)

**An earlier record is malformed.** A nonblank line that does not parse as a JSON object, such as an interrupted final line, blocks approval wherever it occurs in the log, leaving the file unchanged. Read-only reconstruction skips such lines and logs a warning for each. Replay can therefore omit a damaged middle record without returning an HTTP error if the remaining history passes validation. Tests cover a corrupted middle line as well as an interrupted final line. An invalid event object, such as one with an unknown event type, makes replay fail with HTTP 409. Approval also rejects histories that fail its stricter validation. Replay reads pending, escalated or approved history without a model call or a new write. [Malformed-tail approval test](https://github.com/yuan-cloud/denial-review-workbench-reference/blob/9e3ce5aaed54d639cb14a089edfb0e7c51ff06e0/backend/tests/test_approval.py#L191-L213) · [Malformed-tail read test](https://github.com/yuan-cloud/denial-review-workbench-reference/blob/9e3ce5aaed54d639cb14a089edfb0e7c51ff06e0/backend/tests/test_routes.py#L295-L315) · [Mid-stream replay test](https://github.com/yuan-cloud/denial-review-workbench-reference/blob/9e3ce5aaed54d639cb14a089edfb0e7c51ff06e0/backend/tests/test_replay.py#L333-L378) · [Replay byte check](https://github.com/yuan-cloud/denial-review-workbench-reference/blob/9e3ce5aaed54d639cb14a089edfb0e7c51ff06e0/backend/tests/test_approval.py#L917-L942)

## What did the model add?

On December 5, 2026, a separate experiment outside the workbench compared a deterministic checklist with a model (`gpt-6.2-sol`) on one task: deciding which evidence to request for **12 fictional case packets**. The inputs and answer key were fixed before the run.

| Method | Cases passed |
| --- | ---: |
| Deterministic checklist | 12/12 |
| Model | 12/12 |

The model gave **no measured accuracy gain on this task**. Both methods scored perfectly on these cases, so this small evaluation cannot distinguish their relative accuracy. When a policy omitted the allowable note age, both asked for clarification and requested no extra documents. The model requests cost about $0.03 in total. [Scoring method, results and cost](docs/CASE_STUDY.md#synthetic-evidence-request-experiment)

## How changes are verified

The [CI workflow](.github/workflows/ci.yml) runs the backend, frontend and browser checks without a provider key. The [verification record](docs/verification.md#three-case-preview) documents the tested revisions, results and coverage limits. GitHub permalinks preserve the cited revision. Relative links open files in the revision you are reading. Work on the code follows the [contributor and coding-agent rules](AGENTS.md).

## Source use

This repository has no open-source or reuse license. GitHub’s terms permit viewing and forking public repositories on GitHub; redistribution or derivative use beyond those terms needs separate permission from the maintainer. Third-party dependencies keep their own licenses. [GitHub’s licensing guidance](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/licensing-a-repository)

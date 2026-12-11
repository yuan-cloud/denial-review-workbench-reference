# Denial Review Workbench

**AI can draft. Evidence decides what holds up.**

Reviewing an insurance denial requires more than a convincing answer. Reviewers need to inspect the evidence behind findings, identify what is missing, and retain control over the final decision.

Denial Review Workbench supports that work with source-linked findings, compliance escalation, human approval, and a replayable event history.

[Hosted sample](https://workbench.yuanliu.dev/) · [Run locally](docs/quickstart.md) · [Screenshot gallery](docs/screenshots/)

In the hosted sample, you can explore three fictional cases in a read-only preview ([hosted verification](docs/verification.md#hosted-sample)). Model-assisted review, approval and replay run only in the [local operator workflow](#architecture). The screenshots below were rendered locally from the public build, not captured from the hosted site.

Engineering deep dive: [When two approvals arrive together](#when-two-approvals-arrive-together).

![The workbench showing fictional case 002. At the top, an evidence challenge asks whether the progress notes meet the sample's 30-day window; the chosen answer, Not established, is marked as different from the recorded judgment, Contradicted, which is shown with its explanation. Below it, the extracted facts and a gap analysis list two missing items with quoted evidence, beside the source documents, where the Clinical Notes sentence “Progress notes last updated 02/10/2026, outside 30-day window.” is highlighted.](docs/screenshots/public-case-002-source-evidence-desktop.png)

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

**Review a new local run.** The local operator workflow requires the optional operator controls and a configured model provider. The model extracts facts, keyword search retrieves policy excerpts, and the model checks for gaps. If the analysis flags the case for compliance review, the backend blocks drafting and approval; saved case 003 illustrates that gate. Otherwise the model drafts a response that a human can edit and approve. Tests verify enforcement of the escalation gate, not detection accuracy on new cases. Pipeline events and any approval are appended to a local log, one JSON event per line. Replay reconstructs a run from its log without calling a model or modifying the event history. Recovery is a separate operator task. Approval requires no additional model call. [Pipeline branch](https://github.com/yuan-cloud/denial-review-workbench-reference/blob/9e3ce5aaed54d639cb14a089edfb0e7c51ff06e0/backend/app/pipeline.py#L240-L256) · [Approval gate](https://github.com/yuan-cloud/denial-review-workbench-reference/blob/9e3ce5aaed54d639cb14a089edfb0e7c51ff06e0/backend/app/approval.py#L105-L115) · [Architecture notes](docs/architecture.md)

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
- **What the browser sees.** The browser receives the full fictional case-002 snapshot, including fields the UI does not show. A build flag hides the operator controls but does not protect the backend routes. The 86% shown for case 002 is a precomputed confidence value whose calibration has not been established, and the workbench has not been clinically validated.
- **What the public build refuses.** The guarded public build fails if `VITE_OPERATOR_UI` is set at all, even to an empty value. CI runs the guard’s unit tests and the ordinary frontend build, not the guarded build itself. [Build guard](https://github.com/yuan-cloud/denial-review-workbench-reference/blob/9e3ce5aaed54d639cb14a089edfb0e7c51ff06e0/frontend/check-public-build.ts) · [Guard tests](https://github.com/yuan-cloud/denial-review-workbench-reference/blob/9e3ce5aaed54d639cb14a089edfb0e7c51ff06e0/frontend/src/test/publicBuild.test.ts)
- **Who can act.** The API has no authentication, so keep it on loopback and run one backend worker. The reviewer name is supplied by the caller and is not authenticated. Approval records a local decision and sends nothing to a payer. Anyone with sufficient filesystem access can alter the log. [Production boundaries](docs/production-readiness.md)
- **The hosted sample.** It serves the compiled interface with fixed responses for the case list and case 002, and has no Python backend, so there are no model calls, analysis, approval or replay. Dated checks from December 9, 2026, and what they leave unverified, are in the [hosted verification](docs/verification.md#hosted-sample). The [November 10 Caddy observation](docs/verification.md#additional-source-checks-and-a-dated-routing-observation) describes the earlier host.

## Case 002 in the workbench

*Explore sample* on case 002 opens the saved case. *Try evidence challenge* shows a prewritten claim, “The progress notes meet the sample’s 30-day window.” It asks whether the case supports the claim, contradicts it or does not establish it. *Inspect authentic source* moves to Clinical Notes and highlights the cited sentence, and *Return to citation* takes you back to the control you used. The panel also shows the edited sentence from the top of this page and asks whether it matches the source; that comparison is ungraded. [Challenge definitions](frontend/src/evidence-challenges.ts) · [Source and return test](frontend/src/pages/SyntheticPreviewPage.test.tsx#L386-L409)

![The case 002 evidence challenge: the timing claim, the recorded Clinical Notes sentence saying the notes are outside the window, the chosen answer Not established, marked as different from the recorded judgment Contradicted, with the explanation, and the ungraded altered quotation answered Does not match.](docs/screenshots/public-case-002-evidence-challenge.png)

*The evidence-challenge panel, in the same state as the full-page image at the top of this page.* [Full-page original](docs/screenshots/public-case-002-source-evidence-desktop.png)

Selecting *Not established* produces “Your answer: Not established. This differs from the recorded judgment.” The recorded judgment appears only after *Show recorded judgment*: Contradicted, with the explanation. The notes explicitly say they are outside the window, so the packet contradicts the claim even though the interval cannot be recalculated. As the app explains, the judgment “rests on what the fictional record says, not on an independent calculation or clinical determination.”

## Cases 001 and 003

In the local implementation, cases 001 and 003 are bundled with the frontend; the queue and saved case 002 load from the backend.

**001 · Can you verify the interval?** Not every case in the queue is a denial: here the payer’s letter approves the request. The order has a date, but the requested service date is missing, so the interval cannot be verified. Human review in the workbench is still pending.

**003 · Why stop before drafting?** The letter cites conflicting denial reasons, and a required assessment is overdue. The case calls for compliance review and has no saved appeal draft.

<p align="center"><img src="docs/screenshots/public-case-003-escalation-mobile-top.png" width="300" alt="Case 003 on a phone. The escalation message explains why there is no appeal draft."></p>

*Case 003 at phone size (390 × 844), cropped above the facts panel.* [Full phone screen](docs/screenshots/public-case-003-escalation-mobile.png)

## When two approvals arrive together

Approval changes the recorded state of a review. Three situations test its correctness: concurrent requests, uncertain write durability, and malformed event history.

<p align="center"><img src="docs/architecture/two-approvals-one-record.svg" width="472" alt="Conceptual illustration. Requests A and B both try to approve the same pending run. The run-log lock admits one at a time, in either order. Whichever holds it first checks that the run is pending, appends one approval, syncs the log and its folder, and returns 200. The other rereads the history and finds that approval. Compared with it, the same key and request return it with 200 and write nothing new, a different key gets 409 because the run is already approved, and the same key with a changed request gets 409 because the key was used for a different request. The log holds exactly one approval."></p>

*The concurrent case, drawn from the [approval function](https://github.com/yuan-cloud/denial-review-workbench-reference/blob/9e3ce5aaed54d639cb14a089edfb0e7c51ff06e0/backend/app/approval.py#L191-L305) and its [HTTP route](https://github.com/yuan-cloud/denial-review-workbench-reference/blob/9e3ce5aaed54d639cb14a089edfb0e7c51ff06e0/backend/app/main.py#L174-L264).*

**Two requests arrive concurrently.** To commit an approval, the backend locks the run log before reading its history. The lock covers validation and any subsequent append and synchronization attempt. A test on one machine starts two processes that each try to approve the same pending run, once with different idempotency keys and once with the same key. Whichever process gets the lock first records the approval. With different keys, the second is refused as already approved, which the API reports as HTTP 409. With the same key and an identical request, the second returns the original result without writing again. Both scenarios end with exactly one approval in the log. The test calls the approval function directly, and the application still assumes one backend worker. [Race and persisted count](https://github.com/yuan-cloud/denial-review-workbench-reference/blob/9e3ce5aaed54d639cb14a089edfb0e7c51ff06e0/backend/tests/test_approval.py#L872-L914)

**The write succeeds but its durability is uncertain.** If the flush to disk fails after the approval is written, the approval may already be readable even though its durability is unknown. The API returns HTTP 503 and asks for one retry with the same key and an identical request. If the approval is already recorded, the retry revalidates it and attempts to synchronize the log and its parent directory. Only after successful synchronization does it return the original result as a replay. [Changing the request under that key](https://github.com/yuan-cloud/denial-review-workbench-reference/blob/9e3ce5aaed54d639cb14a089edfb0e7c51ff06e0/backend/tests/test_approval.py#L381-L421) is a key conflict (HTTP 409). If the retry reports unsafe history (also HTTP 409) or again returns HTTP 503, stop automatic retries and inspect the persisted history. Recovery requires operator judgment. [Retry test with an injected flush failure](https://github.com/yuan-cloud/denial-review-workbench-reference/blob/9e3ce5aaed54d639cb14a089edfb0e7c51ff06e0/backend/tests/test_approval.py#L429-L464) · [The same retry through the API](https://github.com/yuan-cloud/denial-review-workbench-reference/blob/9e3ce5aaed54d639cb14a089edfb0e7c51ff06e0/backend/tests/test_routes.py#L699-L743) · [Durability check](https://github.com/yuan-cloud/denial-review-workbench-reference/blob/9e3ce5aaed54d639cb14a089edfb0e7c51ff06e0/backend/app/event_store.py#L232-L238)

**An earlier record is malformed.** A nonblank line that does not parse as a JSON object, such as an interrupted final line, blocks approval wherever it occurs in the log, leaving the file unchanged. Read-only reconstruction skips such lines and logs a warning for each. Replay can therefore omit a damaged middle record without returning an HTTP error if the remaining history passes validation. Tests cover a corrupted middle line as well as an interrupted final line. An invalid event object, such as one with an unknown event type, makes replay fail with HTTP 409. Approval also rejects histories that fail its stricter validation. Replay reads pending, escalated or approved history without a model call or a new write. [Malformed-tail approval test](https://github.com/yuan-cloud/denial-review-workbench-reference/blob/9e3ce5aaed54d639cb14a089edfb0e7c51ff06e0/backend/tests/test_approval.py#L191-L213) · [Malformed-tail read test](https://github.com/yuan-cloud/denial-review-workbench-reference/blob/9e3ce5aaed54d639cb14a089edfb0e7c51ff06e0/backend/tests/test_routes.py#L295-L315) · [Mid-stream replay test](https://github.com/yuan-cloud/denial-review-workbench-reference/blob/9e3ce5aaed54d639cb14a089edfb0e7c51ff06e0/backend/tests/test_replay.py#L333-L378) · [Replay byte check](https://github.com/yuan-cloud/denial-review-workbench-reference/blob/9e3ce5aaed54d639cb14a089edfb0e7c51ff06e0/backend/tests/test_approval.py#L917-L942)

## What did the model add?

On December 5, 2026, a separate experiment outside the workbench compared a deterministic checklist with a model (`gpt-6.2-sol`) on one task: deciding which evidence to request for **12 fictional case packets**. The inputs and answer key were fixed before the run.

| Method | Cases passed |
| --- | ---: |
| Deterministic checklist | 12/12 |
| Model | 12/12 |

The model gave **no measured accuracy gain on this task**. Both methods scored perfectly on these cases, so this small evaluation cannot distinguish their relative accuracy. When a policy omitted the allowable note age, both asked for clarification and requested no extra documents. The model requests cost about $0.03 in total. [Scoring method, results and cost](docs/CASE_STUDY.md#synthetic-evidence-request-experiment)

## How changes are verified

The [CI workflow](.github/workflows/ci.yml) runs the backend, frontend and browser checks without a provider key. The [verification record](docs/verification.md#three-case-preview) documents the tested revisions, results and coverage limits. Code and test links in this README are pinned to one commit, so their line numbers stay accurate as the code changes. Work on the code follows the [contributor and coding-agent rules](AGENTS.md).

## Source use

This repository has no open-source or reuse license. GitHub’s terms permit viewing and forking public repositories on GitHub; redistribution or derivative use beyond those terms needs separate permission from the maintainer. Third-party dependencies keep their own licenses. [GitHub’s licensing guidance](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/licensing-a-repository)

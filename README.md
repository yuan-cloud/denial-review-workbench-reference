# Denial Review Workbench

**AI can draft. Evidence decides what holds up.**

A fluent answer is not necessarily a supported one. When software helps people review consequential documents, they need to see where a claim came from, recognize when the evidence is insufficient, and keep control of what happens next.

Denial Review Workbench explores that problem through insurance denial review: source-linked findings, explicit escalation, human approval and a replayable event history.

- [Open the hosted sample](https://workbench.yuanliu.dev/) and choose *Explore sample* on case 002. It is not yet verified to match this source; the walkthroughs below come from local runs.
- See [what happens when two approvals arrive together](#when-two-approvals-arrive-together).

![The workbench showing fictional case 002. At the top, an evidence challenge asks whether the progress notes meet the sample's 30-day window; the answer chosen, Not established, gets the reply “Reconsider. Contradicted.” Below it, the extracted facts and a gap analysis list two missing items with quoted evidence, beside the source documents, where the Clinical Notes sentence “Progress notes last updated 02/10/2026, outside 30-day window.” is highlighted.](docs/screenshots/public-case-002-source-evidence-desktop.png)

*Fictional case 002, local Chromium capture, December 2, 2026: an evidence challenge above the extracted facts, gap analysis and example draft, with the source documents and the highlighted citation on the right.* [Full-size image](docs/screenshots/public-case-002-source-evidence-desktop.png) · [Screenshot gallery](docs/screenshots/)

## Would you ask for newer notes?

In fictional case 002, Example Health Plan denied authorization for a skilled nursing visit. Its [denial letter](data/cases/case-002/denial-letter.md) asks for a signed physician order and progress notes within 30 days.

The edited line below changes one word of the notes on purpose. It still reads fluently, and it reverses the answer.

**[Original, from Clinical Notes](data/cases/case-002/notes.md#L3)**<br>
Progress notes last updated 02/10/2026, **outside** 30-day window.

**Edited for this example** (one word changed)<br>
Progress notes last updated 02/10/2026, **within** 30-day window.

![The Clinical Notes card in the workbench. The sentence “Progress notes last updated 02/10/2026, outside 30-day window.” is highlighted above a Return to citation button.](docs/screenshots/public-case-002-clinical-notes-detail.png)

*Screenshot of the workbench: following the citation highlights the original sentence. [More of this case](#case-002-in-the-workbench).*

**Yes.** The [saved draft](data/cases/case-002/saved_demo_run.json#L63-L66) asks for “the most recent progress notes dated within 30 days” and the signed physician order, which the notes say is not on file. Trust the edited line and you would not ask for newer notes.

The citation settles what the notes say, not whether the timing claim is clinically true. The letter says “within 30 days” and no more. A [saved policy excerpt](data/cases/case-002/saved_demo_run.json#L24-L27) adds “of service”; its origin is unverified. The [authorization request](data/cases/case-002/auth-request.md) gives no service date, so you cannot count the days yourself. The workbench draws the same line: “Quotes locate text; they do not prove clinical truth.”

[Open all three saved cases locally](docs/quickstart.md). This needs a dependency installation but no model API key.

## Architecture

<p align="center"><img src="docs/architecture/source-to-decision.svg" width="472" alt="A highlighted passage in a source document is cited by a finding, and a dashed line leads from the finding back to that passage. The finding then goes to a person, who makes the decision."></p>

<p align="center"><img src="docs/architecture/review-paths.svg" width="472" alt="A saved finding leads through its citation to a passage. A new local analysis can flag escalation and block both drafting and approval. Without a flag, the model drafts and a human can edit and approve. A local run logs its events whether or not it escalates."></p>

**Inspect a saved case.** Follow a finding’s citation to the exact passage or see that no match was found. You judge what the words support. Opening a saved case calls no model, runs no policy retrieval, records no approval and replays no log. For case 002, the findings, the draft and the two policy excerpts on screen were saved with the case. Neither excerpt appears word for word in the fictional [Facility A example policy](data/policies/facility-a.md#L5-L8), and the [data lineage](docs/data-lineage.md) record calls their origin unverified.

**Review a new local run.** With the optional operator controls and a configured provider, the model extracts facts, keyword search retrieves policy, and the model checks for gaps. When the analysis flags a case for compliance review, the backend blocks drafting and approval. Saved case 003 illustrates that gate. Without a flag the model drafts a response, which a human can edit and approve. The tests check enforcement after the flag is set. Detection accuracy on new cases is unknown. Pipeline events and any approval go to a local log, one JSON event per line. Replay rebuilds a run's state from that log: it calls no model, adds no events and repairs nothing. Approval needs no new model call either. [Pipeline branch](https://github.com/yuan-cloud/denial-review-workbench-reference/blob/9e3ce5aaed54d639cb14a089edfb0e7c51ff06e0/backend/app/pipeline.py#L240-L256) · [Approval gate](https://github.com/yuan-cloud/denial-review-workbench-reference/blob/9e3ce5aaed54d639cb14a089edfb0e7c51ff06e0/backend/app/approval.py#L105-L115) · [Architecture notes](docs/architecture.md)

**Stack and status**

| Part | Details |
| --- | --- |
| Backend | Python 3.13, FastAPI and Pydantic. Each run's log is a JSON Lines file guarded by an advisory file lock. |
| Frontend | React 18, TypeScript and Vite 5, tested with Vitest. Bun installs the packages and runs the scripts, with Node.js also on the path ([why](docs/quickstart.md#prerequisites)). |
| Model | Optional, through one Anthropic adapter, currently `claude-sonnet-4-6`. Saved cases need no model and no API key. |
| Platform | POSIX, one machine, one backend worker. Native Windows Python is not supported. |
| Status | A reference project with fictional data, not production software, with no reuse license ([source use](#source-use)). The boundaries below say what is and is not established. |

## Security, data and review boundaries

The three case packets and two example policies were written for this demonstration. They contain no patient records. Use fictional records only. [Data lineage](docs/data-lineage.md)

- **What the CI scan covers.** The workflow scans selected source and fixture files for four configured sensitive terms. Its scope excludes images, Git history and other paths and file types. A clean result cannot establish the absence of identifiers or secrets. [Scan scope and failure handling](https://github.com/yuan-cloud/denial-review-workbench-reference/blob/9e3ce5aaed54d639cb14a089edfb0e7c51ff06e0/.github/workflows/ci.yml#L79-L98)
- **What the browser sees.** The browser gets the full fictional case-002 snapshot, including fields the UI omits. A build flag hides operator controls but leaves backend routes unprotected. The 86% shown for case 002 is a precomputed confidence value. Its calibration has not been established. The workbench has no clinical validation.
- **What the public build refuses.** Even an empty `VITE_OPERATOR_UI` makes the guarded public build fail. CI runs the guard’s unit tests and the ordinary frontend build, which does not invoke the guarded public-build command. [Build guard](https://github.com/yuan-cloud/denial-review-workbench-reference/blob/9e3ce5aaed54d639cb14a089edfb0e7c51ff06e0/frontend/check-public-build.ts) · [Guard tests](https://github.com/yuan-cloud/denial-review-workbench-reference/blob/9e3ce5aaed54d639cb14a089edfb0e7c51ff06e0/frontend/src/test/publicBuild.test.ts)
- **Who can act.** Keep the unauthenticated API on loopback and use one backend worker. The caller supplies the reviewer name. Approval records a local decision and sends nothing to a payer. Anyone with sufficient filesystem access can alter the log. [Production boundaries](docs/production-readiness.md)
- **The hosted sample.** A one-time read-only inspection of the hosted server on November 10, 2026 found the run routes (`/runs*`) denied in the HTTPS routes examined. That is a dated observation, not continuous verification. [Routing observation](docs/verification.md#additional-source-checks-and-a-dated-routing-observation)

## Case 002 in the workbench

This walkthrough was demonstrated in a local run and has not been confirmed on the hosted sample. Locally, *Explore sample* on case 002 opens the saved case. *Try evidence challenge* shows a prewritten claim, “The progress notes meet the sample's 30-day window.” It asks whether the case supports the claim, contradicts it or does not establish it. *Inspect authentic source* moves to Clinical Notes and highlights the cited sentence. *Return to citation* puts you back on the control you used. Separately, the panel shows the edited sentence from the top of this page and asks whether it matches the source. That comparison is ungraded. [Challenge definitions](https://github.com/yuan-cloud/denial-review-workbench-reference/blob/9e3ce5aaed54d639cb14a089edfb0e7c51ff06e0/frontend/src/evidence-challenges.ts) · [Source and return test](https://github.com/yuan-cloud/denial-review-workbench-reference/blob/9e3ce5aaed54d639cb14a089edfb0e7c51ff06e0/frontend/src/pages/SyntheticPreviewPage.test.tsx#L271-L290)

![The case 002 evidence challenge: the timing claim, the recorded Clinical Notes sentence saying the notes are outside the window, the chosen answer Not established with the reply “Reconsider. Contradicted.”, and the ungraded altered quotation.](docs/screenshots/public-case-002-evidence-challenge.png)

*The evidence-challenge panel, cropped without other changes from a full-page local Chromium capture of case 002 on December 2, 2026. The frontend read the saved case through an isolated backend.* [Full-page original](docs/screenshots/public-case-002-source-evidence-desktop.png)

In this screenshot the answer chosen was *Not established*, and the app replied “Reconsider. Contradicted.” The notes say outright that they are outside the window, so the case contradicts the claim even though the interval cannot be recalculated. The app calls this “a judgment about the supplied fictional packet, not an independent clinical determination.” To run it yourself, start with the [local quickstart](docs/quickstart.md).

## Cases 001 and 003

Both are bundled with the frontend. The queue and saved case 002 load from the backend.

**001 · Can you verify the interval?** Not every case in the queue is a denial: here the payer’s letter approves the request. The order has a date, but the requested service date is missing, so the interval cannot be verified. Human review in the workbench is still pending.

**003 · Why stop before drafting?** The letter cites conflicting denial reasons and a required assessment is overdue. The case calls for compliance review and has no saved appeal draft.

<p align="center"><img src="docs/screenshots/public-case-003-escalation-mobile-top.png" width="300" alt="Case 003 on a phone. The escalation message explains why there is no appeal draft."></p>

*Case 003, local Chromium capture at 390 × 844, December 2, 2026, cropped above the facts panel.* [Full phone screen](docs/screenshots/public-case-003-escalation-mobile.png)

## When two approvals arrive together

A human approval is not just a button click. It changes the recorded state of a review.

What happens if two requests arrive concurrently? What if the write succeeds but its durability is uncertain? What if an earlier record is malformed?

<p align="center"><img src="docs/architecture/two-approvals-one-record.svg" width="472" alt="Conceptual illustration. Requests A and B both try to approve the same pending run. The run-log lock admits one at a time, in either order. Whichever holds it first checks that the run is pending, appends one approval, syncs the log and its folder, and returns 200. The other rereads the history and finds that approval. Compared with it, the same key and request return it with 200 and write nothing new, a different key gets 409 because the run is already approved, and the same key with a changed request gets 409 because the key was used for a different request. The log holds exactly one approval."></p>

*The diagram shows the concurrent case; the durability and malformed-record cases follow in text. Its order and responses follow the [approval function](https://github.com/yuan-cloud/denial-review-workbench-reference/blob/9e3ce5aaed54d639cb14a089edfb0e7c51ff06e0/backend/app/approval.py#L191-L305) and its [HTTP route](https://github.com/yuan-cloud/denial-review-workbench-reference/blob/9e3ce5aaed54d639cb14a089edfb0e7c51ff06e0/backend/app/main.py#L174-L264).*

**Two requests arrive concurrently.** Each approval takes the run-log lock before reading the history and holds it until its write is synced. On one machine, a test starts two processes that approve the same pending run, once with different idempotency keys and once with the same key. Whichever process gets the lock first records the approval. With different keys, the second is refused as already approved, which the API reports as HTTP 409. With the same key and an identical request, the second returns the original result without writing again. In both scenarios the log ends with exactly one approval. The test calls the approval function directly, and the application still assumes one backend worker. [Race and persisted count](https://github.com/yuan-cloud/denial-review-workbench-reference/blob/9e3ce5aaed54d639cb14a089edfb0e7c51ff06e0/backend/tests/test_approval.py#L872-L914)

**The write succeeds but its durability is uncertain.** If the disk flush fails after the approval is written, the approval can be readable while its durability is unknown. The API returns HTTP 503 and calls for one retry with the same key and identical request. The handler revalidates the stored result and syncs the log and its parent directory before returning it as a replay. [Changing the request under that key](https://github.com/yuan-cloud/denial-review-workbench-reference/blob/9e3ce5aaed54d639cb14a089edfb0e7c51ff06e0/backend/tests/test_approval.py#L381-L421) yields HTTP 409, a key conflict. If the retry reports unsafe history (HTTP 409), stop: recovery is a manual operator step, not automatic. [Retry test with an injected flush failure](https://github.com/yuan-cloud/denial-review-workbench-reference/blob/9e3ce5aaed54d639cb14a089edfb0e7c51ff06e0/backend/tests/test_approval.py#L429-L464) · [The same retry through the API](https://github.com/yuan-cloud/denial-review-workbench-reference/blob/9e3ce5aaed54d639cb14a089edfb0e7c51ff06e0/backend/tests/test_routes.py#L699-L743) · [Durability check](https://github.com/yuan-cloud/denial-review-workbench-reference/blob/9e3ce5aaed54d639cb14a089edfb0e7c51ff06e0/backend/app/event_store.py#L232-L238)

**An earlier record is malformed.** A malformed record anywhere in the log, such as an interrupted final line, blocks approval and leaves the file unchanged. Read-only replay skips an unreadable line wherever it is, rebuilds the run from the remaining records and leaves the file as it is, so a damaged record in the middle can drop out of view without an error. Tests cover a corrupted middle line as well as an interrupted final line. When a readable record is invalid, such as an unknown event type, the history cannot be reconstructed safely and replay fails with HTTP 409. Replay reads pending, escalated or approved history without a model call or a new write. [Malformed-tail approval test](https://github.com/yuan-cloud/denial-review-workbench-reference/blob/9e3ce5aaed54d639cb14a089edfb0e7c51ff06e0/backend/tests/test_approval.py#L191-L213) · [Malformed-tail read test](https://github.com/yuan-cloud/denial-review-workbench-reference/blob/9e3ce5aaed54d639cb14a089edfb0e7c51ff06e0/backend/tests/test_routes.py#L295-L315) · [Mid-stream replay test](https://github.com/yuan-cloud/denial-review-workbench-reference/blob/9e3ce5aaed54d639cb14a089edfb0e7c51ff06e0/backend/tests/test_replay.py#L333-L378) · [Replay byte check](https://github.com/yuan-cloud/denial-review-workbench-reference/blob/9e3ce5aaed54d639cb14a089edfb0e7c51ff06e0/backend/tests/test_approval.py#L917-L942)

## What did the model add?

A separate experiment on December 5, 2026 asked which evidence to request from **12 frozen fictional case files**. A deterministic checklist and a model (`gpt-6.2-sol`, not the workbench's adapter) were scored against the same answer key, which was fixed before the run.

| Method | Cases passed |
| --- | ---: |
| Deterministic checklist | 12/12 |
| Model | 12/12 |

The model gave **no measured accuracy gain on this task**. With both at full marks, a test this small cannot rank the two methods. When a policy omitted the allowable note age, both methods asked for clarification and requested no extra documents. The 12 model requests cost $0.032598. [Scoring method, results and cost](docs/CASE_STUDY.md#synthetic-evidence-request-experiment)

## How changes are verified

The [contributor and coding-agent rules](AGENTS.md) govern work on the software. The [CI workflow](.github/workflows/ci.yml) checks the backend, frontend and browser without a provider key. The [dated verification record](docs/verification.md#three-case-preview) gives tested revisions, counts and limits. Code and test links in this README point to a fixed commit, so their line numbers stay accurate as the code changes.

## Source use

This repository carries no open-source or reuse license. GitHub’s terms permit viewing and forking public repositories on GitHub. Obtain separate permission from the maintainer for redistribution or derivative use beyond those terms. Third-party dependencies retain their own licenses. [GitHub’s licensing guidance](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/licensing-a-repository)

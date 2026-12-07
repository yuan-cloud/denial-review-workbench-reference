# Denial Review Workbench

Check a draft response to an insurance denial by following each citation back to the case file.

- [Open hosted case 002](https://workbench.yuanliu.dev/) and choose *Explore sample* to inspect a saved example.
- [See how two approval attempts leave one record](https://github.com/yuan-cloud/denial-review-workbench-reference/blob/9e3ce5aaed54d639cb14a089edfb0e7c51ff06e0/backend/tests/test_approval.py#L872-L914) in a one-machine test.

## Would you ask for newer notes?

In fictional case 002, Example Health Plan denied authorization for a skilled nursing visit. Its [denial letter](data/cases/case-002/denial-letter.md) asks for a signed physician order and progress notes within 30 days.

**[Original, from Clinical Notes](data/cases/case-002/notes.md#L3)**<br>
Progress notes last updated 02/10/2026, **outside** 30-day window.

**Edited for this example** (one word changed)<br>
Progress notes last updated 02/10/2026, **within** 30-day window.

![The Clinical Notes card in the workbench. The sentence “Progress notes last updated 02/10/2026, outside 30-day window.” is highlighted above a Return to citation button.](docs/screenshots/public-case-002-clinical-notes-detail.png)

*Screenshot, not live: following the citation highlights the original. [See the full screenshot](#case-002-in-the-workbench).*

**Yes.** The [saved draft](data/cases/case-002/saved_demo_run.json#L63-L66) asks for “the most recent progress notes dated within 30 days” and the signed physician order, which the notes say is not on file. Trust the edited line and you would not ask for newer notes.

The letter says “within 30 days” and no more. A [saved policy excerpt](data/cases/case-002/saved_demo_run.json#L24-L27) adds “of service”; its origin is unverified. The [authorization request](data/cases/case-002/auth-request.md) gives no service date, so you can confirm what the note says but cannot count the days yourself.

[Open all three saved cases locally](docs/quickstart.md). This needs installed dependencies but no model API key.

## Architecture

<p align="center"><img src="docs/architecture/review-paths.svg" width="472" alt="A saved finding leads through its citation to a passage. A new local analysis can flag escalation and block both drafting and approval. A local run logs its events whether or not it escalates."></p>

**Inspect a saved case.** Follow a finding’s citation to the exact passage or see that no match was found. You judge what the words support. Opening a saved case calls no model, runs no policy retrieval, records no approval and replays no log. For case 002, the findings, the draft and the two policy excerpts on screen were saved with the case. Neither excerpt appears word for word in the fictional [Facility A example policy](data/policies/facility-a.md#L5-L8), and the [data lineage](docs/data-lineage.md) record calls their origin unverified.

**Review a new local run.** With the optional operator controls and a configured provider, the model extracts facts, keyword search retrieves policy, and the model checks for gaps. When the analysis flags a case for compliance review, the backend blocks drafting and approval. Saved case 003 illustrates that gate. Without a flag the model drafts a response, which a human can edit and approve. The tests check enforcement after the flag is set. Detection accuracy on new cases is unknown. Pipeline events and any approval go to a local log, one JSON event per line. Approval and replay need no new model call. Replay reads that log without adding events. [Pipeline branch](https://github.com/yuan-cloud/denial-review-workbench-reference/blob/9e3ce5aaed54d639cb14a089edfb0e7c51ff06e0/backend/app/pipeline.py#L240-L256) · [Approval gate](https://github.com/yuan-cloud/denial-review-workbench-reference/blob/9e3ce5aaed54d639cb14a089edfb0e7c51ff06e0/backend/app/approval.py#L105-L115)

## Security, data and review boundaries

The three case packets and two example policies were written for this demonstration. They contain no patient records. Use fictional records only. [Data lineage](docs/data-lineage.md)

- **What the CI scan covers.** The workflow scans selected source and fixture files for four configured sensitive terms. Its scope excludes images, Git history and other paths and file types. A clean result cannot establish the absence of identifiers or secrets. [Scan scope and failure handling](https://github.com/yuan-cloud/denial-review-workbench-reference/blob/9e3ce5aaed54d639cb14a089edfb0e7c51ff06e0/.github/workflows/ci.yml#L79-L98)
- **What the browser sees.** The browser gets the full fictional case-002 snapshot, including fields the UI omits. A build flag hides operator controls but leaves backend routes unprotected. The 86% shown for case 002 is a precomputed confidence value. Its calibration has not been established. The workbench has no clinical validation.
- **Who can act.** Keep the unauthenticated API on loopback and use one backend worker. The caller supplies the reviewer name. Approval records a local decision and sends nothing to a payer. Anyone with sufficient filesystem access can alter the log. [Production boundaries](docs/production-readiness.md)

## Case 002 in the workbench

This walkthrough was demonstrated in a local run and has not been confirmed on the hosted sample. Locally, *Explore sample* on case 002 opens the saved case. *Try evidence challenge* shows a prewritten claim, “The progress notes meet the sample's 30-day window.” It asks whether the case supports the claim, contradicts it or does not establish it. *Inspect authentic source* moves to Clinical Notes and highlights the cited sentence. *Return to citation* puts you back on the control you used. Separately, the panel shows the edited sentence from the top of this page and asks whether it matches the source. That comparison is ungraded. [Challenge definitions](https://github.com/yuan-cloud/denial-review-workbench-reference/blob/9e3ce5aaed54d639cb14a089edfb0e7c51ff06e0/frontend/src/evidence-challenges.ts) · [Source and return test](https://github.com/yuan-cloud/denial-review-workbench-reference/blob/9e3ce5aaed54d639cb14a089edfb0e7c51ff06e0/frontend/src/pages/SyntheticPreviewPage.test.tsx#L271-L290)

![Case 002 shows a timing claim alongside the highlighted passage that describes the notes as outside the window.](docs/screenshots/public-case-002-source-evidence-desktop.png)

*Case 002, local Chromium capture, December 2, 2026. The frontend read the saved case through an isolated backend. This is a screenshot, so its buttons do nothing.* [Open the original desktop image at full size](docs/screenshots/public-case-002-source-evidence-desktop.png)

In this screenshot the answer chosen was *Not established*, and the app replied “Reconsider. Contradicted.” The notes say outright that they are outside the window, so the case contradicts the claim even though the interval cannot be recalculated. To run it yourself, start with the [local quickstart](docs/quickstart.md).

## Cases 001 and 003

Both are bundled with the frontend. The queue and saved case 002 load from the backend.

**001 · Can you verify the interval?** Here the payer’s letter approves the request. The order has a date, but the requested service date is missing, so the interval cannot be verified. Human review in the workbench is still pending.

**003 · Why stop before drafting?** The letter cites conflicting denial reasons and a required assessment is overdue. The case calls for compliance review and has no saved appeal draft.

<img src="docs/screenshots/public-case-003-escalation-mobile.png" width="300" alt="Case 003 on a phone. The escalation message explains why there is no appeal draft.">

*Case 003, local Chromium capture at 390 × 844, December 2, 2026. The screenshot stops at the bottom of the phone screen, partway through a field.*

## Four failure cases and their tests

**Two approvals arrive together.** The handler locks the run log before checking its history. On one machine, two processes submit approvals with matching or different keys. In both cases the test counts exactly one approval in the log. The application still assumes one backend worker. [Race and persisted count](https://github.com/yuan-cloud/denial-review-workbench-reference/blob/9e3ce5aaed54d639cb14a089edfb0e7c51ff06e0/backend/tests/test_approval.py#L872-L914)

**The disk flush fails.** An approval can be readable while its durability is unknown. The API returns HTTP 503 and calls for one retry with the same key and identical request. The handler validates the stored result and syncs the log and its parent directory before returning it. [Changing the request under that key](https://github.com/yuan-cloud/denial-review-workbench-reference/blob/9e3ce5aaed54d639cb14a089edfb0e7c51ff06e0/backend/tests/test_approval.py#L381-L421) yields a conflict. If the retry reports unsafe history, stop. [Retry test with an injected flush failure](https://github.com/yuan-cloud/denial-review-workbench-reference/blob/9e3ce5aaed54d639cb14a089edfb0e7c51ff06e0/backend/tests/test_approval.py#L429-L464) · [Durability check](https://github.com/yuan-cloud/denial-review-workbench-reference/blob/9e3ce5aaed54d639cb14a089edfb0e7c51ff06e0/backend/app/event_store.py#L232-L238)

**The log ends in a malformed record.** A malformed trailing record blocks approval. Replay can still read a valid prefix without repairing the file. Replay can fail when the history cannot be reconstructed safely. Replay reads pending, escalated or approved history without a model call or a new write. [Malformed-tail approval test](https://github.com/yuan-cloud/denial-review-workbench-reference/blob/9e3ce5aaed54d639cb14a089edfb0e7c51ff06e0/backend/tests/test_approval.py#L191-L213) · [Read-only prefix test](https://github.com/yuan-cloud/denial-review-workbench-reference/blob/9e3ce5aaed54d639cb14a089edfb0e7c51ff06e0/backend/tests/test_routes.py#L295-L315) · [Replay byte check](https://github.com/yuan-cloud/denial-review-workbench-reference/blob/9e3ce5aaed54d639cb14a089edfb0e7c51ff06e0/backend/tests/test_approval.py#L917-L942)

**An operator flag reaches the public build.** Even an empty `VITE_OPERATOR_UI` makes the guarded public build fail. CI runs the guard’s unit tests and the ordinary frontend build. That build does not invoke the guarded public-build command. [Build guard](https://github.com/yuan-cloud/denial-review-workbench-reference/blob/9e3ce5aaed54d639cb14a089edfb0e7c51ff06e0/frontend/check-public-build.ts) · [Guard tests](https://github.com/yuan-cloud/denial-review-workbench-reference/blob/9e3ce5aaed54d639cb14a089edfb0e7c51ff06e0/frontend/src/test/publicBuild.test.ts)

## What did the model add?

A separate experiment asked which evidence to request from **12 frozen fictional case files**. Both methods were scored against the same answer key.

| Method | Cases passed |
| --- | ---: |
| Deterministic checklist | 12/12 |
| Model | 12/12 |

The model gave **no measured accuracy gain on this task**. When a policy omitted the allowable note age, both methods asked for clarification and requested no extra documents. The 12 model requests cost $0.032598. [Scoring method, results and cost](docs/CASE_STUDY.md#synthetic-evidence-request-experiment)

## How changes are verified

The [contributor and coding-agent rules](AGENTS.md) govern work on the software. The [CI workflow](.github/workflows/ci.yml) checks the backend, frontend and browser without a provider key. The [dated verification record](docs/verification.md#three-case-preview) gives tested revisions, counts and limits.

## Source use

This repository carries no open-source or reuse license. GitHub’s terms permit viewing and forking public repositories on GitHub. Obtain separate permission from the maintainer for redistribution or derivative use beyond those terms. Third-party dependencies retain their own licenses. [GitHub’s licensing guidance](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/licensing-a-repository)

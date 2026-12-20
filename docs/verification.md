# Verification

This page records which checks were actually executed, which parts of the product they cover, and what remains unverified. All test fixtures discussed here are fictional. None of the automated checks invoked a paid model provider.

## Local approval verification

On December 15, 2026, local provider-free checks of the approval changes passed: 556 backend tests with 117 subtests and 440 frontend tests. TypeScript, the ordinary build and the guarded public build also passed. The tests exercise uncertain writes, matching and conflicting requests, approval provenance on ordinary reads and replay, and late or lost responses in the editor. They use synthetic runs and injected failures. They do not establish recovery after a power loss.

The owned-backend GET suite and Chromium smoke run separately in CI. The hosted checks below describe the read-only sample.

## Three-case preview

On December 2, 2026, a local Chromium run exercised all three cases at 1280 × 900 and 390 × 844. It covered all nine graded choices, both ungraded choices, exact source highlighting, return focus, six reloads after an answer and source inspection, and request accounting. Answering added no application request. These keyboard, geometry, contrast and forced-colors checks cover the tested browser states. They do not establish screen-reader or WCAG conformance.

The earlier README images of cases 002 and 003 were rendered on December 10, 2026, from the public build of this source, the files that `scripts/build-public-site.sh` produces. A headless Chromium opened them at 1280 × 900 and 390 × 844, every request was answered from those files, and network access was blocked. On case 002 the page answered the challenge with *Not established*, showed the recorded judgment, answered the ungraded comparison with *Does not match* and inspected the source. The full-page capture is kept, and the evidence-challenge panel and the Clinical Notes card are clips of the same page state. The case 003 images are the first 390 × 844 viewport after opening the sample, and its top above the facts panel. Two renders were byte-identical. These are local renders; none records a hosted release.

On December 17, 2026, Chromium rendered the guarded public build locally with intercepted requests. The gallery shows the queue at 1440 × 1000, the full case 002 page captured at a 1280 × 900 viewport, and the first 390 × 844 viewport of case 003. The challenge and Clinical Notes details are crops of the same case 002 image. Case 003 is uncropped. These images document the local build. The [hosted checks](#hosted-sample) are separate.

All five jobs passed on [PR #1](https://github.com/yuan-cloud/denial-review-workbench-reference/actions/runs/47480567032) and on [merged `main` at `fbf2de7`](https://github.com/yuan-cloud/denial-review-workbench-reference/actions/runs/47482383784). Both tested the same source tree. On each run, 230 backend tests, 88 subtests and 314 frontend tests passed. Two owned-backend GET tests passed and 19 paid or mutating tests were skipped. The Chromium smoke covered desktop and mobile, with 85 contrast measurements and 16 screenshots.

CI used loopback services and the ordinary frontend build. The guarded public build passed separately on the same tree during local verification. The November results below describe the earlier one-preview version.

## Hosted sample

### December 9, 2026

On December 9, 2026, the canonical URL `https://workbench.yuanliu.dev/` moved from the earlier host to a Vercel deployment of the read-only preview. The deployment serves the compiled interface and fixed responses for `GET /cases` and `GET /demo-fallback/case-002`; cases 001 and 003 are bundled in the interface. It has no Python backend, model provider, analysis, approval or replay routes. Those exist only in the local operator workflow.

That day, an anonymous HTTP client and a signed-out headless Chromium on one Mac checked the canonical URL twice: first by connecting directly to Vercel's address without using public DNS, and later through public DNS. Both runs gave the same results. Each time the server presented a Let's Encrypt certificate for `*.yuanliu.dev` and `yuanliu.dev`, expiring March 1, 2027.

- **Files served.** Twelve GET requests, some repeated or with a query string, returned bodies byte-identical to the frozen release files: the page (also at `/index.html`), its script and stylesheet, a second script that the page does not reference, the case list and the case-002 response. Nine HEAD requests returned the expected lengths. The page (`index.html`) had SHA-256 `77ace47956ca424dbb9fcc4d79f9ee11da4a2015e85b8a7792cd5eb004679281`.
- **Browser journey.** At 1280 × 900 and 390 × 844, the browser opened the queue and each of the three cases. For each case it chose the recorded answer to the evidence challenge, and the panel confirmed it as correct. On case 002 it also chose **Does not match** in the ungraded comparison. It then activated **Inspect authentic source** with the keyboard and found the exact passage highlighted, and **Return to citation** moved focus back to that control. After closing the panel, it went back to the queue, where focus returned to the case's **Explore sample** button. The page showed no Run Review, Approve or Replay control and no text field. No application error occurred and no cookie was set. The browser requested only the page, its script and stylesheet, `/cases` and `/demo-fallback/case-002`, and each response was byte-identical to the frozen release files.
- **Denied and absent routes.** Of 48 further requests, `/runs` and eight variants returned 403: a trailing slash, a subpath, mixed case, percent-encoded letters, an encoded slash, a longer name beginning with `runs`, and `/runs/../cases` sent as written. HEAD, POST, PUT, PATCH, DELETE and OPTIONS on `/runs` also returned 403. `//runs` redirected (308) to `/runs`, and `/./runs` and `/cases/../runs` returned 404. POST to each of the seven served paths, and PUT, PATCH, DELETE and OPTIONS on `/cases`, received the deployment's own 405 response. Sixteen GET requests to absent paths returned 404, as did HEAD, POST and OPTIONS on one of them. The absent paths included `/health`, `/docs`, `/openapi.json`, `/demo-fallback/case-001`, other spellings of the served paths and build files such as `/.vercel/output/config.json`. Another 22 requests to 16 internal function and build paths also returned 404: 16 GET requests and 6 POST requests.
- **Unusual methods.** The check then sent `CUSTOM /cases`. Vercel answered it with a 405 of its own instead of the deployment's 405 response, so this shows only that the platform refused the method. The next request, `CUSTOM /runs`, met Vercel's security challenge (403 with `x-vercel-mitigated: challenge`) on both runs. The challenge is a platform response and says nothing about the deployment's routing. The check stopped there, so `TRACE /cases` was never sent to the canonical URL.

Before the move, the same deployment was checked at its protected, Vercel-generated hostname, using the maintainer's access-bypass credential rather than anonymous access. There, `CUSTOM /cases` and `CUSTOM /runs` both received the same platform 405. `TRACE /cases` was sent without the credential and received a 405. That response could have come from the platform or from the hostname's access protection. None of these responses shows how the deployment itself handles those methods, and none stands in for a check at the canonical URL.

These are dated observations from one client over IPv4. They show which files were served and how the routes answered at that time. They do not tie the deployed files to a specific commit of this repository: the files were compared with a frozen build, and no build from this source was compared with them. The hosted browser journey chose only the recorded answers and one of the two ungraded options. Wrong answers, the other ungraded option, reloads, reopening the challenge after closing it, visual layout, typography and screen readers were not checked on the hosted site. The December 2 local run above covered every answer choice and reloads in a local build. Behavior in other regions or browsers, and at later times, is not established.

### December 19, 2026

The canonical URL moved to a new Vercel deployment of the read-only preview. The maintainer's build record identifies commit [`ee1382f4`](https://github.com/yuan-cloud/denial-review-workbench-reference/commit/ee1382f4bdc14c4e8a69632008c1e3fe65edb53a) with a separately reviewed change to request case data from the page's own origin. The checked-in public build now uses that same-origin configuration.

**Before the move.** The staged deployment was ready as a production-target build with no production domain attached, and its recorded build inputs matched the reviewed release: the commit, the source tree, the build environment with `VITE_API_BASE=/`, and the release manifest. Immediately before the switch, a read-only look at the Vercel project showed the candidate ready with no aliases, the then-current production deployment still eligible for rollback, and two production domains listed for promotion. These were reads of the project, not requests to the public site.

**The move.** At 10:47 UTC, the Vercel dashboard showed the staged deployment as current in production with `workbench.yuanliu.dev` attached.

**Not recorded.** No HTTP request to the public site and no browser session after the move is recorded here. The five response bodies below are the reviewed release files the deployment was built to serve. They were not fetched from the live site in this record. The headers and statuses the release is designed to give (no-store on the page and JSON responses, `nosniff`, the content security policy `connect-src 'self'; object-src 'none'; base-uri 'none'`, and the 403, 404 and 405 route responses) come from an offline model of the route handlers, not from live requests.

| Path | Body bytes | SHA-256 |
| --- | ---: | --- |
| `/` | 576 | `0ff5f7fbb9f8651df5cb3e8e016285cca6cabaa884c516dbca47831224dceada` |
| `/cases` | 1,049 | `d55d5f42ff21e487d971c3c41f22f186b591ece3f50d0c5bbe8799cee85461f6` |
| `/demo-fallback/case-002` | 6,052 | `e1c06b9079f937c753501c0b0c4b69be7f31ffaf56e74f25d3cfd6ad55140b83` |
| `/assets/index-CfAcmR8F.js` | 200,932 | `f4d52b04ddba8b6b8c295ae299c940b2fd00ec3a98a01016a7faf4ac1cc308bd` |
| `/assets/index-DSZuLxSR.css` | 9,108 | `cd00bf7ec715d3dfe0cf4438367493bcc64b9babd9335d43d840b0d44cefaf3b` |

### Same-origin build regression

To bring the hosted fix into source, the [regression test](../frontend/src/test/publicOrigin.test.ts) builds the guarded frontend and renders its compiled entry in an isolated simulated DOM at `https://preview.example.test`. It intercepts all application fetches and supplies only the two synthetic GET responses. Run with the predecessor's pinned base, `https://workbench.yuanliu.dev`, the build requested `/cases` from that host and failed the origin assertion. With `VITE_API_BASE=/`, the queue rendered all three cases and case 002 loaded from the test page's own origin. The full frontend suite passed 482 tests, and type checking, the ordinary build and the guarded public build passed.

**Local browser check, December 20, 2026.** In Chromium on one Mac, the guarded public build was served from loopback under two hostnames, with the two synthetic responses served from files. Each time it requested `/cases` and `/demo-fallback/case-002` from the serving host's own origin, listed three cases, rendered case 002 and logged no console errors. The predecessor build, which pinned `https://workbench.yuanliu.dev`, requested `/cases` from that host instead and the queue did not load; that request was blocked locally and never sent. A build with `VITE_API_BASE=http://127.0.0.1:18000` loaded the queue and case 002 from that separate API origin. This says nothing about the hosted site.

A rebuild from the hash-verified source files of `a6aa890a` plus the source changes above, using the locked frontend dependencies and Bun 1.3.8, produced the same page, script and stylesheet hashes listed above. The saved case-002 file matches its listed hash, and the `/cases` body matches the staged release file. The Vercel deployment configuration, the complete commit-export release script and the promotion itself were not exercised.

## First GitHub CI run for this repository

On November 17, 2026, GitHub Actions ran the checked-in workflow (`.github/workflows/ci.yml`) in this repository on its first commit, `97a5c3f41648e5ed9bfca17e176e25f243921bb8`, after a push to `main`: [run 44128792850](https://github.com/yuan-cloud/denial-review-workbench-reference/actions/runs/44128792850). All five jobs completed with a conclusion of success: Backend pytest (unit + routes), Frontend vitest, Owned backend GET checks, Provider-free Playwright case-list smoke, and Sensitive-term grep. This records the job conclusions only. The counts and coverage in the next section come from the earlier run on a predecessor snapshot. The workflow does not run the guarded public build or any hosted-site check, and the sensitive-term grep covers only its configured patterns and folders.

## Earlier GitHub CI on a predecessor snapshot

On November 11, 2026, before this repository existed, GitHub Actions ran the checked-in workflow in a separate, non-public repository on a predecessor snapshot of this source containing 101 tracked files, and all five jobs passed. That run did not execute in this repository and cannot be linked here. The first commit of this repository differs from that snapshot only in seven Markdown files (`README.md`, `AGENTS.md` and five files under `docs/`), none of which a CI job reads. The counts in the table below come from that earlier run, not from this repository's run recorded above.

| CI job | Result | What it covers |
| --- | --- | --- |
| Backend pytest (unit + routes) | PASS: 229 passed, 73 subtests passed | Provider-free tests on Python 3.13.18, including 24 offline Caddy containment tests and the three CI-policy tests. The separately gated integration file is excluded |
| Frontend Vitest | PASS: 198 tests in 12 files | Component and API tests, `tsc --noEmit`, and the ordinary Vite build (41 modules). CI does not run the guarded public build |
| Owned backend GET checks | PASS: 2 passed, 19 skipped | Two permitted GET tests against a backend the fixture starts itself. The 19 paid or mutating tests are always skipped |
| Provider-free Playwright case-list smoke | PASS: 1 test, Chromium | A built frontend and an owned loopback backend at 1280 and 390 CSS pixels: the case queue, **Explore sample** for case-002, keyboard activation of a citation with exact-quote highlighting, and no Run Review, Approve or Replay control. Not the hosted site |
| Sensitive-term grep | PASS: no matches | Only the patterns defined in CI; not a comprehensive secret or privacy audit |

That earlier run confirms that those checks executed on the predecessor snapshot. It is not this repository's CI result, which is recorded above. Neither run proves that the website is running that frontend, that all third-party distribution rights are cleared, or that an authenticated production workflow exists.

## Frontend build and local browser evidence

On November 10, 2026, the earlier one-preview frontend completed the following checks on macOS. The November 11 run above reproduced the test total, the type check and the ordinary build; the guarded public build and the artifact hash were not reproduced in that run.

| Check | Result |
| --- | --- |
| Frozen-lockfile Bun install | 178 packages, Bun 1.3.8, with install scripts disabled |
| Frontend unit tests | **198 passed** across 12 test files |
| TypeScript typecheck | PASS |
| Guarded production-mode public build | PASS, Vite 5.4.21, 41 modules |
| `dist/index.html` SHA-256 | `88b2b55f818d04b5bb45cb7fc1dfec93eba196a7acefbfc467afc67f9c6c55d4` |

The public build required `NODE_ENV=production`, the exact `VITE_API_BASE=https://workbench.yuanliu.dev`, and an absent `VITE_OPERATOR_UI`. This is a build-configuration check, **not** an authorization or deployment check.

On November 11, Chromium rendered the actual compiled `index.html` and JavaScript bundle with an in-memory fixture for the case list and saved case-002 response. It did not send requests to the hosted backend.

- Desktop: functional queue and case-002 walkthrough at 1440 CSS pixels.
- Mobile: functional walkthrough at 390 CSS pixels, with a known Documents heading/badge wrapping issue.
- Only `GET /cases` and `GET /demo-fallback/case-002` were observed by the local fixture.
- The preview displayed three documents, two missing-document findings, source quote highlighting and a read-only next action; no Run Review, Approve or Replay controls were visible.

The [original case review screenshot](https://github.com/yuan-cloud/denial-review-workbench-reference/blob/8de2e33120a936e7cba5b5f1572658e751385a20/docs/screenshots/public-case-002-source-evidence-desktop.png) and [original queue screenshot](https://github.com/yuan-cloud/denial-review-workbench-reference/blob/8de2e33120a936e7cba5b5f1572658e751385a20/docs/screenshots/public-synthetic-queue-desktop.png) came from the November local build.

## Additional source checks and a dated routing observation

On November 10, 2026, a local Python 3.13.5 environment with provider keys absent passed **229 backend tests** and **73 subtests**. The offline Caddy containment suite passed 24 tests, and the CI-policy suite passed its three checks, including its 45 mutation cases. The November 11 run above reproduced the same totals.

One further item concerns the server that hosted the sample until December 9, 2026, not this source. On November 10, 2026, a one-time, read-only inspection of that server's Caddy configuration found `/runs*` denied in the HTTPS routes examined. The offline fixture tests did not verify that server: they run without Caddy against checked-in fixture files. The inspection is a dated observation, not current runtime proof. It did not test TLS, backend authentication or whether the hosted site serves this frontend, and it does not cover any configuration change since. See [production boundaries](production-readiness.md). The current hosting is described under [Hosted sample](#hosted-sample).

## Local quickstart and test run

On November 13, 2026, the two [quickstart](quickstart.md) commands were run on Linux from the earlier one-preview source, with Python 3.13.7, Bun 1.3.14 and no provider key in the environment. The run differed from the quickstart as written in two ways:

- **Backend port.** The backend listened on port 18000 because 8000 was already in use on that machine, and `VITE_API_BASE` was set to match. The frontend used the documented port 5274. The commands were not run with port 8000.
- **Dependencies.** Nothing was installed for the check. It reused a Python environment that already met the runtime minimums in `requirements.txt`, and frontend packages that were already installed, each at the version recorded in `frontend/bun.lock`. A fresh `pip install` or `bun install` was not run, so the check does not show that installation succeeds.

With those differences:

- Both processes started and listened on `127.0.0.1` only.
- `GET /health`, `GET /cases` and `GET /demo-fallback/case-002` returned 200, and the saved snapshot contained seven events. The same route returned 404 for case-001 and case-003.
- Headless Chromium 147 completed the quickstart walkthrough at 1440 and 390 CSS pixels: three listed cases, **Explore sample** on case-002, three documents and two missing items, keyboard activation of a citation with the exact quotation highlighted, and **Back to case queue** returning focus to the sample button. No Run Review, Approve or Replay control appeared. The browser sent only `GET /cases` and `GET /demo-fallback/case-002` to the backend.
- An interrupt signal, as sent by Ctrl-C, stopped both processes and released both ports. No run log was written.

This was a development-server check on one machine. It did not exercise a fresh installation, the documented port 8000, the hosted site, the optional operator workflow or a production build.

On the same machine and date, again without installing anything, the earlier one-preview source passed the 229 backend tests, the 24 Caddy fixture tests, the CI-policy suite with its 45 mutation cases, the TypeScript check, the ordinary build (41 modules) and all 198 frontend tests with Node.js 24.16.0 as `node`. With Bun's `node` shim first on the path instead, one timing-sensitive `RunPage` test timed out in two of two runs.

## Not established by these checks

- Live HTTP and browser behavior of the public site after the December 19 promotion, and reproduction of the complete December 19 deployment configuration from a fresh checkout. The local checks above cover the source changes and the five response bodies, not the hosted deployment.
- Per-job counts from the November 17 run beyond the conclusions recorded here. The November 11 counts come from a run on a predecessor snapshot elsewhere.
- The quickstart exactly as documented. The November 13 check substituted backend port 18000 and reused installed dependencies; a fresh installation, the port-8000 commands and platforms other than that Linux machine were not tested. The CI workflow installs its own dependencies and starts the backend and a built frontend through its own harness, not through the quickstart commands.
- Routing, TLS or access control beyond the dated hosted checks and November 10 inspection. The Caddy fixture tests run offline.
- Any release, deployment or rollback of the hosted site through this repository. It contains no deployment, release or rollback tooling; `build:public` is a guarded build command and the Caddy files are test fixtures. The hosted releases, including those of December 9 and December 19, were performed outside this repository.
- Backend authentication, reviewer identity validation, or authorization for direct model and approval routes.
- Model accuracy, calibrated confidence, policy completeness or clinical correctness.
- Real-patient-data handling, HIPAA compliance, production backup recovery, physical power-loss behavior or tamper-evident storage.
- A complete source-rights, dependency-license, vulnerability, or secret-exposure clearance.

Use the [local synthetic quickstart](quickstart.md) for the supported preview. A successful local test or source-level security check is not a substitute for hosted acceptance and access-control verification.

# Local synthetic sample

All three fictional cases open without a provider key. The queue loads from the local backend. Cases 001 and 003 use frontend fixtures. Case 002 loads a saved backend snapshot.

## Prerequisites

Use a POSIX environment with Python 3.13, Bun and Node.js. Bun installs the frontend packages and runs their scripts. Keep Node.js on the path as well: in the November 13 check the frontend tests passed with Node.js 24.16.0, while with Bun's `node` shim first on the path one timing-sensitive test timed out. The backend imports `fcntl` at startup and does not support native Windows Python as written.

The two start commands below were checked on November 13, 2026, on Linux with Python 3.13.7 and Bun 1.3.14, with two differences from this page: the backend ran on port 18000 instead of 8000, with `VITE_API_BASE` set to match, and the dependencies were already installed. The commands have not been run exactly as written with port 8000, and the installation commands below have not been tested from a clean checkout. [Verification](verification.md) records what that check covered and what it did not. A local run does not establish that the hosted site serves this frontend.

## Install dependencies

From the repository root, create the Python environment at `.venv/` that the start commands assume, install the [Python requirements](../requirements.txt), then install the [frontend packages](../frontend/package.json) as recorded in the frontend lockfile:

```sh
python3.13 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
(cd frontend && bun install --frozen-lockfile)
```

Installation needs network access to the Python and npm package registries. The Python requirements set minimum versions only, so pip installs the newest compatible releases, which may differ from the versions used in earlier checks. The root `package.json` lists only the Playwright test runner used in CI, which the sample does not need. If you use an existing environment instead, substitute its path for `.venv/` in the commands below. Use only synthetic case material and keep credentials out of the repository.

## Start the read-only demonstration

In one terminal, from the repository root:

```sh
cd backend
env -u ANTHROPIC_API_KEY FRONTEND_URL=http://127.0.0.1:5274 \
  ../.venv/bin/python -B -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```

In another terminal, from the repository root:

```sh
cd frontend
env -u VITE_OPERATOR_UI VITE_PORT=5274 VITE_API_BASE=http://127.0.0.1:8000 \
  bun run dev --host 127.0.0.1
```

Keep `VITE_OPERATOR_UI` absent from any local Vite environment files as well. If either port is already occupied, stop and choose a consistent pair of local settings; do not attach to an unknown service. The frontend's strict-port setting prevents silently moving to a different port.

Open `http://127.0.0.1:5274`, choose **Explore sample** on case 002 and select **Try evidence challenge**. Judge the timing claim, then select **Inspect authentic source**. The highlighted Clinical Notes sentence says the notes were outside the 30-day window. **Return to citation** restores the initiating control. Try **Inspect original wording** in the ungraded exercise. Return to the queue and open cases 001 and 003 to inspect the missing service date and the escalation explanation. The displayed documentation request is a draft. Opening the example sends nothing to the payer.

Among other routes, the API exposes `GET /health`, `GET /cases` and `GET /demo-fallback/case-002`. The last route sends the entire saved `RunStatus`, including seven synthetic events; the UI selects display fields in the browser. A missing or invalid fixture produces an error rather than silently invoking a model. See [data lineage](data-lineage.md).

The backend remains unauthenticated even when the UI is read-only. Loopback binding limits exposure to the local interface but does not protect against other local callers. Stop both foreground processes with Ctrl-C when finished.

## Optional local operator workflow

This is separate from the sample quickstart. It requires an isolated local environment, explicit operator intent and a provider key for live pipeline work. Setting `VITE_OPERATOR_UI=true` before starting the frontend enables Run Review, approval and replay controls. The UI flag is not authentication.

Starting a run may incur provider charges and append logs under `data/runs/`. Approval writes a final recommendation with an idempotency key. Replay reads existing event history without a model call. None of those operations is needed to inspect the saved sample. Do not point the operator UI at a public service or use real patient data. The [case study](CASE_STUDY.md) and [production boundaries](production-readiness.md) describe failure handling and limits.

## Builds and verification

Ordinary `bun run build` uses the current frontend environment and does not apply the public guard. The separately defined `build:public` requires production mode, `VITE_API_BASE=/` exactly, and complete absence of `VITE_OPERATOR_UI`. The guarded preview requests its case list and case 002 snapshot from the origin serving the page. The guard checks build configuration; it does not verify a deployed server.

`scripts/build-public-site.sh <newOutDir> [expected.sha256]`, run from the repository root of a clean checkout with `frontend/node_modules` installed, builds the read-only preview from the committed revision. It exports the commit, runs `build:public` twice in separate copies, adds the two fixed responses that the preview reads (`cases` and `demo-fallback/case-002`, written by `scripts/static_responses.py`) and requires both results to be byte-identical. With an expected file list it also requires the site to match that list and marks the manifest as a release build. It installs, deploys and deletes nothing.

See [verification](verification.md) for executed checks and unverified behavior, and [architecture](architecture.md) for routing and build configuration.

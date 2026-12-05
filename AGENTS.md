# AGENTS.md | Denial Review Workbench (public source)

Instructions for coding assistants and contributors inspecting this **curated public snapshot**. These are project conventions, **not permission** to modify a repository, call a paid service, access a server, publish releases or change Git history. The maintainer's scoped approval and higher-priority security requirements always apply.

## What this project is

FastAPI/Pydantic backend, React/TypeScript/Vite frontend, local JSONL event log, three fictional case packets and two fictional policy packs. The default public UI offers three read-only fictional cases with authored evidence challenges. It does not run a model, approve a case or replay persisted history. The optional operator workflow has different privileges and is not authorized by this document.

Start with [README.md](README.md), [architecture](docs/architecture.md), [data lineage](docs/data-lineage.md) and [production boundaries](docs/production-readiness.md). This source may be published before the hosted frontend release; verify hosted claims separately.

## Code map

- `backend/app/main.py`: FastAPI routes, startup seeding, persisted-log-before-cache behavior.
- `backend/app/pipeline.py`: bounded extraction, keyword policy retrieval, gap analysis and conditional drafting.
- `backend/app/providers/anthropic_client.py`: adapter for optional paid provider calls. Never call it in routine tests.
- `backend/app/approval.py`: locked, state-validated and idempotent approval.
- `backend/app/event_store.py`: append-only JSONL, per-run advisory file locks and durability outcome classes.
- `backend/app/replay.py`: read-only projection from event history.
- `backend/app/state.py`: single-process in-memory run cache, not `FastAPI.app.state`.
- `frontend/src/pages/SyntheticPreviewPage.tsx`: three-case preview and challenge state.
- `frontend/src/components/DocumentPanel.tsx`: sample exact quote matching; operator fallback is separate.
- `frontend/check-public-build.ts`: rejects operator flags in public production builds.
- `data/cases/`, `data/policies/`: intentionally synthetic examples.

## Invariants to preserve

1. **No real patient data.** Never add PHI, live credentials, secret files, local run histories, or private infrastructure details.
2. **Sample is not replay.** The two bundled previews and the saved case-002 response are display fixtures. The browser receives the full case-002 snapshot, including its synthetic events. The UI projection provides no server-side redaction.
3. **Citations in sample mode are exact and nonempty.** Report missing quotes rather than inventing or silently normalizing evidence. A located quote does not prove the related inference.
4. **Suggestions are not approvals.** Escalation suppresses drafting and prohibits approval server-side. A user-supplied reviewer label does not authenticate identity.
5. **Approval identity matters.** The same idempotency key and identical request may retrieve the original result; conflicting requests must not append additional approval events.
6. **Persisted logs precede cache.** A persisted log that cannot be reconstructed safely is an error, not permission to serve stale cached state. Read-only reconstruction skips unparseable lines; approval rejects them. `is_replay_response` is response metadata, not an event field.
7. **Replay has no side effects.** No provider calls, log appends or repair-on-read.
8. **Keep the event store conservative.** The filesystem lock, partial-write handling and uncertain-outcome distinctions are correctness requirements, not optional conveniences.
9. **One bounded provider path.** All model calls go through the provider adapter. Do not add automatic retries of unknown run-creation outcomes or unapproved paid calls.
10. **Frontend mode is not access control.** The public production build excludes `VITE_OPERATOR_UI`, but direct FastAPI authorization is absent. An illustrative Caddy fixture or an earlier routing inspection is not a deployment permission.
11. **Preserve the small UI router and data mappings.** `App.tsx` uses a `View` union; Vite uses `strictPort`; case document types must match the explicit backend mapping and `frontend/src/types.ts`.
12. **Do not infer permissions from a test PASS.** The provider-free browser harness owns its loopback children and blocks requests outside its allowlist. Never point it at a deployed backend.

13. Verify the loaded packet before grading an authored challenge. Unavailable verification offers no judgment. Keep the altered quotation ungraded and the original source inspectable.

## Verification lanes

Use only in an isolated local checkout with the correct dependencies installed and no provider key. These are reference entry points, not instructions to install dependencies or contact production.

| From | Check | What it covers |
| --- | --- | --- |
| repository root | `python3 -I -B backend/tests/test_ci_test_safety.py` | CI workflow and browser/owned-backend policy mutations |
| repository root | `python3 -I -B backend/tests/test_caddy_containment.py` | Offline Caddy fixture semantics, **not** live routing |
| `backend/` | `python -m pytest tests/ -v --ignore=tests/test_integration.py` | Provider-free backend unit and route checks |
| `frontend/` | `bun run test` | Unit/component/API and build-guard tests |
| `frontend/` | `bun run typecheck` | TypeScript types |
| `frontend/` | `bun run build` | Ordinary build, **not** the guarded public build |

`bun run build:public` additionally requires `NODE_ENV=production`, `VITE_API_BASE=https://workbench.yuanliu.dev` exactly, and **absence** of `VITE_OPERATOR_UI` even in environment files. Its success proves build configuration, not hosted availability. The Playwright smoke and the owned-backend GET integration fixture require their documented isolation and ownership setup; avoid launching them against ambient servers.

The `test_integration.py` file contains 19 unconditionally skipped paid/mutating legacy cases. A pytest exit code of zero does not mean those cases ran. Record passed, failed and skipped counts, input commits, test environment and the precise files changed. See [verification](docs/verification.md) for dated evidence.

## Change discipline

- Inspect the active branch, working tree, tracked paths and actual task before editing. Reconcile unexpected changes rather than overwriting or deleting them.
- Make the smallest reviewed change, protect its test coverage, and report before/after behavior. Treat claims and screenshots as evidence requiring verification.
- Never install hooks, run broad replacement scripts, delete files, stage, commit, push, open PRs, merge or publish without the maintainer's exact approval.
- Do not copy private engineering history, internal issue-tracker data, operational secrets or proprietary documents into this public snapshot.
- Do not use real provider credentials or exercise production POST routes. Use fictional case material for all demonstrations.

**Source-use status:** publicly inspectable does not automatically mean open source. No explicit reuse license is included; applicable hosting-platform terms and separately granted permissions govern use.

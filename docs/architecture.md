# Architecture

The application has two paths: a saved synthetic preview for read-only exploration, and an optional local operator workflow. They share display components and types but have different side effects.

```mermaid
flowchart TD
    Queue["Default case queue"] -->|"GET /cases"| API["FastAPI"]
    Queue --> Bundled["Cases 001 and 003 · bundled fixtures"]
    Bundled --> Projection
    Queue --> Sample["Case 002 · saved snapshot"]
    Sample -->|"GET /demo-fallback/case-002"| Saved["Saved synthetic RunStatus"]
    Saved --> Projection["Browser validates and selects display fields"]
    Projection --> Challenge["Browser verifies packet and authored judgment"]
    Operator["Optional local operator UI"] -->|"POST /runs"| Pipeline["Extract → retrieve → analyze → conditional draft"]
    Pipeline --> Provider["Anthropic adapter"]
    Pipeline --> Log["Local JSONL log"]
    Operator -->|"POST /runs/id/approve"| Approval["Lock → validate → append → sync"]
    Approval --> Log
    Operator -->|"GET run or replay"| Replay["Read-only event projection"]
    Log --> Replay
```

## Saved preview

[App.tsx](../frontend/src/App.tsx) uses a `View` union for case, preview and operator-run views. Unless `VITE_OPERATOR_UI` is exactly `true`, run controls are not exposed. Cases 001 and 003 load bundled fixtures. Case 002 reads the backend snapshot.

[GET /demo-fallback/{case_id}](../backend/app/main.py) validates the case identifier, reads `saved_demo_run.json` and validates it as `RunStatus`. The case-002 response includes the full snapshot: top-level documents, policy excerpts, facts, findings, recommendation, run identifiers and seven synthetic events. Missing saved fixtures return 404; invalid JSON or schema produces 500. The route does not invoke the pipeline, approval or persisted-log replay.

[getSavedSample](../frontend/src/api.ts) requests that response, validates the display shape and returns only the top-level presentation fields. This is browser-side validation and projection. It is not server-side minimization, redaction or a confidentiality boundary; nested objects are retained as supplied once accepted. The entire response must be suitable for exposure.

[SyntheticPreviewPage](../frontend/src/pages/SyntheticPreviewPage.tsx) renders source inspection, facts, gaps and the case-specific outcome. The browser checks a SHA-256 digest of the canonical case, facility, documents and policy text, plus the expected evidence references and case state, before offering an authored judgment. Source inspection and answers use the loaded sample. Closing the challenge or reloading clears the answer. It provides loading, error and retry states, focus restoration and evidence navigation. It has no approval editor or persisted replay control. See [data lineage](data-lineage.md) for the distinction between top-level fixture content and nested event payloads.

## Local operator workflow

| Route | Behavior and side effects |
| --- | --- |
| `GET /health` | Returns static health/phase information; it does not test provider or storage readiness. |
| `GET /cases` | Reads and validates metadata for the three fixed synthetic cases. |
| `POST /runs` | Runs the synchronous pipeline, may call the provider, and appends events to local storage. |
| `GET /runs/{run_id}` | Gives an existing event log precedence; otherwise returns cached state or 404. |
| `POST /runs/{run_id}/approve` | Requires an idempotency key, validates authoritative history under lock, and persists approval or returns a conflict/error. |
| `GET /runs/{run_id}/replay` | Reconstructs persisted events without provider calls or writes; missing history returns 404. |
| `GET /demo-fallback/{case_id}` | Reads the saved synthetic snapshot; only case-002 has one. |

The backend implements no authentication or authorization. The CORS origin and frontend operator switch do not restrict direct API callers.

[pipeline.py](../backend/app/pipeline.py) owns orchestration. It loads recognized Markdown documents, requests fact extraction, performs keyword policy retrieval, requests gap analysis, then drafts only if `should_escalate` is false. That is at most three application-level model-stage calls. SDK retries may cause additional transport requests. The model's escalation flag controls branching; prompt instructions about confidence are not an independent deterministic threshold check.

[policy_search.py](../backend/app/policy_search.py) scores sections of a facility Markdown file with keyword substring hits, returns at most three matches, or uses the first two sections if nothing matches. It makes no model calls. [schemas.py](../backend/app/schemas.py) validates data shapes; TypeScript types are maintained separately.

## Approval and persistence

[state.py](../backend/app/state.py) owns the in-memory dictionary. Startup seeds the three mock snapshots. This cache is process-local and disappears on restart; it is not shared multi-worker state.

[event_store.py](../backend/app/event_store.py) stores `data/runs/{run_id}.jsonl` relative to the repository. Appends hold a per-path thread lock and an advisory `flock` file lock, taken through Python's `fcntl` module, with bounded acquisition time. The writer handles partial writes and synchronizes the file and directory. Read-only access does not create a missing log.

[approval.py](../backend/app/approval.py) validates and commits under one exclusive run-log lock. It requires a complete supported event sequence and rejects malformed history, escalation and unsafe bootstrap state. A newly created log can bootstrap a validated in-memory pending snapshot together with its approval. An existing empty or interrupted bootstrap is not silently replaced.

The final approval includes the recommendation, optional caller-supplied reviewer label and SHA-256 identities for the key and canonical request. Identical retries can reconfirm durability and return the original result; conflicting requests or another approval key return 409. The reviewer label is not authenticated. The cache is updated only after the durable commit; a cache-update failure does not undo that commit.

Persistence errors distinguish definitely uncommitted from unknown outcomes. For an unknown durability outcome, retry once with the same key and identical request. The retry may confirm the existing approval, complete an eligible pending approval, reject unsafe history or report another persistence failure. An approved read alone cannot confirm durability. Leave a continuing unknown outcome unconfirmed and preserve unsafe history. For a definitely uncommitted approval, use the same key if the route advises a retry. If an interrupted bootstrap left audit bytes, preserve them for operator recovery and stop automatic retries. This does not provide atomic transactions across a whole pipeline, backup/restore, tamper evidence or distributed storage guarantees.

## Retrieval and replay semantics

A normal GET with an existing log calls replay first. Unsafe reconstruction returns 409 and unavailable storage returns 503; cached state cannot override the log. Without a log, cached startup or runtime state may be returned.

[replay.py](../backend/app/replay.py) reconstructs domain fields from event payloads. The `approved` event supplies the final recommendation; escalation takes precedence when findings require it. Read-only replay uses the event reader's valid records, which can skip malformed JSONL lines. Approval separately checks those malformed lines and uses strict event-sequence validation. A readable projection is therefore not certification that the audit log is approvable.

Explicit replay sets `is_replay_response`; normal GET reconstruction clears it. The flag is response metadata, not a persisted event field. The saved preview takes a different path and does not replay its synthetic nested events.

## Edge containment and build guard

The [illustrative fixture](../backend/tests/fixtures/caddy/README.md) defines HTTP non-ACME redirection, HTTPS routing, local upstreams for health/cases/saved samples, a `/runs*` 403 handler, and a static catch-all. Its containment tests check fixed template/rendered bytes and rejection mutations without running Caddy, so they verify the fixture and no running server. **Separately**, a one-time, read-only inspection of the hosted server's Caddy configuration on November 10, 2026, found `/runs*` denied. That is a dated observation, not current runtime proof: it did not check TLS or authentication, show that the hosted site serves this frontend, or authorize a configuration change. See [verification](verification.md).

[check-public-build.ts](../frontend/check-public-build.ts) requires production mode, `NODE_ENV=production`, an exact `VITE_API_BASE=https://workbench.yuanliu.dev`, and complete absence of `VITE_OPERATOR_UI`, even when empty or false. Ordinary builds do not apply that guard. Compiling that URL does not contact or verify the host.

The Vite development port is strict, and the backend CORS origin must match the selected frontend origin. The [quickstart](quickstart.md) uses explicit loopback addresses. See [verification](verification.md) for actual local checks and [production boundaries](production-readiness.md) for unresolved risks.

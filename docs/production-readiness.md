# Production boundaries

This is a synthetic-data workflow prototype. Its code demonstrates source inspection, proposed actions, local approval persistence and read-only replay. The saved preview is provider-free. None of this establishes readiness for real patient information, clinical use or regulated production.

## Current controls and their limits

| Area | Implemented behavior | Remaining boundary |
| --- | --- | --- |
| Human review | Pending recommendations can be edited and approved; escalation blocks approval. | The optional reviewer label is unauthenticated. Approval does not establish correctness or send an appeal. |
| Persistence | Run-log locking, durable append attempts, explicit write-outcome errors and idempotent approval retries. | Local JSONL is not a database transaction, immutable storage, tamper evidence or a backup system. |
| Reconstruction | Existing logs take precedence over cached state; replay makes no model calls or new writes. | Read-only replay can skip malformed records. Strict approval rejects unsafe histories; recovery still needs an operator. |
| Preview | Three read-only previews and browser-checked, authored challenges. Cases 001 and 003 are bundled. | Case 002 returns the full snapshot, including synthetic events. Browser projection does not minimize the response. |
| Edge policy | An illustrative Caddy fixture denies the whole `/runs*` prefix with 403. Offline tests pin its template and rendered bytes and reject weakening mutations without starting Caddy. | The fixture is not an installed configuration, and its tests verify no running server. A one-time, read-only inspection of the hosted server's Caddy configuration on November 10, 2026, found `/runs*` denied; that is a dated observation, not current runtime proof, and it did not cover TLS, authentication or which frontend the site serves. |
| Automated testing | The checked-in GitHub Actions workflow defines provider-free unit/route tests, frontend checks, two owned-backend GET checks and a guarded browser smoke. | The workflow exercises loopback services only, never the hosted site. Paid/mutating integration coverage remains unconditionally skipped. This repository's own CI run on its first commit (November 17, 2026) completed all five jobs successfully; see [verification records](verification.md). |

See [verification](verification.md) for the checks that were executed and what each one covers.

## Access and local loopback risk

The FastAPI backend has **no authentication or authorization**. Anyone able to reach it may read available cases, invoke paid pipeline work, or submit approval requests. A frontend build flag cannot restrict direct callers. CORS constrains browser response access; it does not authenticate a request or protect a service from other local clients.

Bind optional local services to loopback and use only synthetic data in an isolated environment. Other processes or users able to reach that interface can still call it. Do not expose the backend directly or treat a local demonstration as a deployment recipe. Production access control, authenticated reviewer identity, authorization checks, request limits and abuse protection are separate work.

## Storage, concurrency and recovery

In-memory state remains a process-local dictionary, with mock seeding at startup. Persisted logs are authoritative when present, but that does not make the whole application a supported multi-worker or distributed service. The run-log locks cover file access; they do not supply shared session state or eliminate all filesystem assumptions.

The writer synchronizes file and directory metadata, and tests exercise concurrency and simulated write failures. Successful local tests cannot establish behavior after power loss, storage failure or a change in filesystem semantics. The project provides no verified backup/restore process, retention policy, encryption-at-rest design, access audit, disaster-recovery objective or operational recovery runbook.

Preserve ambiguous or interrupted audit bytes for inspection. Do not repair by deleting history or automatically retry a failed pipeline. Approval retries must follow the route's same-key guidance; malformed histories and interrupted bootstrap cases require explicit recovery decisions.

## Model and data boundaries

All included case packets, policy text, expected outcomes and saved snapshots are fictional demonstration material. The small fixture set is not a representative evaluation corpus. Confidence values are model/sample fields, not calibrated probabilities or measured accuracy.

Keyword retrieval can return irrelevant sections or omit necessary policy. Schema checks do not establish factual accuracy, citation support, clinical validity or a correct coverage decision. Prompts and phrase normalization are tuned to these examples. No claim is made for handling real patient data, de-identification quality, HIPAA certification or other compliance approval.

The provider adapter has timeout/error handling, but no production evaluation, cost-governance or service-level guarantee has been demonstrated. Logs use Python logging; production aggregation, metrics, alerts and tracing remain unverified.

## Automated checks

The checked-in workflow does not require provider credentials for automatic jobs. Its integration fixture owns its child backend and permits two GET tests; 19 paid/mutating tests are always skipped. The browser job selects only [harness.spec.ts](../e2e/harness.spec.ts), which limits requests to owned loopback origins and permitted methods/paths and blocks service workers and WebSockets. The CI safety policy checks pinned source bytes, 60 adversarial mutations and how the workflow handles grep errors. On November 11, 2026, before this repository existed, all five jobs passed on the earlier one-preview source in a separate, non-public repository. On November 17, 2026, all five jobs also completed successfully in this repository on its first commit ([run 44128792850](https://github.com/yuan-cloud/denial-review-workbench-reference/actions/runs/44128792850)). Neither result establishes hosted frontend publication or production authorization.

The workflow's narrow content grep is not a comprehensive privacy or secret scan. Executed results are recorded in [verification](verification.md).

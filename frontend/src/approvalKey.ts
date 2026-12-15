// One idempotency key per run, kept across reloads, navigation and draft edits.
//
// sessionStorage survives a reload of the same tab and is authoritative when it works; a Map
// is used only where storage throws or silently drops writes (private mode, blocked site data). The key is removed only when the server
// confirms the approval, never because the draft changed: a changed draft under the same
// key is what lets the server tell a retry from a different request.

const PREFIX = "drw.approval-key.v1.";
const memory = new Map<string, string>();

function storage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

export function peekApprovalKey(runId: string): string | null {
  let stored: string | null = null;
  try {
    stored = storage()?.getItem(PREFIX + runId) ?? null;
  } catch {
    stored = null;
  }
  return stored ?? memory.get(runId) ?? null;
}

export function getApprovalKey(runId: string): string {
  const existing = peekApprovalKey(runId);
  if (existing) {
    return existing;
  }
  const created = crypto.randomUUID();
  try {
    storage()?.setItem(PREFIX + runId, created);
    if (storage()?.getItem(PREFIX + runId) !== created) {
      memory.set(runId, created);
    }
  } catch {
    // Storage is unavailable: the in-memory copy keeps the key stable for this page session.
    memory.set(runId, created);
  }
  return created;
}

export function clearApprovalKey(runId: string): void {
  memory.delete(runId);
  try {
    storage()?.removeItem(PREFIX + runId);
  } catch {
    // Nothing else to clear.
  }
}

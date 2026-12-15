import payerPreview from "./case-001.preview.json?raw";
import escalationPreview from "./case-003.preview.json?raw";
import type { CaseListItem, RunStatus, CaseDocument, CaseFacts, CaseFindings, Recommendation, EvidenceRef } from "./types";

const DEFAULT_API_BASE = "http://localhost:8000";

type ApiErrorPayload = {
  detail?: unknown;
  error?: unknown;
  message?: unknown;
  outcome?: unknown;
  reason?: unknown;
  retry?: unknown;
};

// Machine-readable approval outcome (see backend /runs/{id}/approve). Absent on older servers.
export type ApprovalOutcome = "committed" | "not_committed" | "conflict" | "unresolved";
export type ApprovalRetry = "same_key" | "never" | "operator" | "status";

export class ApiError extends Error {
  status: number;
  method: string;
  path: string;
  detail: string | null;
  outcome: ApprovalOutcome | null;
  reason: string | null;
  retry: ApprovalRetry | null;

  constructor({
    method,
    path,
    status,
    detail,
    outcome = null,
    reason = null,
    retry = null,
  }: {
    method: string;
    path: string;
    status: number;
    detail: string | null;
    outcome?: ApprovalOutcome | null;
    reason?: string | null;
    retry?: ApprovalRetry | null;
  }) {
    super(
      detail
        ? `${method} ${path} failed: ${status} (${detail})`
        : `${method} ${path} failed: ${status}`
    );
    this.name = "ApiError";
    this.status = status;
    this.method = method;
    this.path = path;
    this.detail = detail;
    this.outcome = outcome;
    this.reason = reason;
    this.retry = retry;
  }
}

function readApiBaseEnv(): string | undefined {
  const env = (
    import.meta as ImportMeta & {
      env?: Record<string, string | undefined>;
    }
  ).env;
  return env?.VITE_API_BASE;
}

export function getApiBase(): string {
  return resolveApiBase(readApiBaseEnv());
}

export function resolveApiBase(rawValue?: string): string {
  const raw = rawValue?.trim() || DEFAULT_API_BASE;
  return raw.replace(/\/+$/, "");
}

function getErrorDetail(payload: ApiErrorPayload | string | null): string | null {
  if (!payload) {
    return null;
  }

  if (typeof payload === "string") {
    return payload.trim() || null;
  }

  const candidates = [payload.detail, payload.error, payload.message];
  for (const candidate of candidates) {
    if (typeof candidate === "string" && candidate.trim()) {
      return candidate.trim();
    }
  }

  return null;
}

const OUTCOMES: readonly string[] = ["committed", "not_committed", "conflict", "unresolved"];
const RETRIES: readonly string[] = ["same_key", "never", "operator", "status"];

async function parseErrorBody(response: Response): Promise<{
  detail: string | null;
  outcome: ApprovalOutcome | null;
  reason: string | null;
  retry: ApprovalRetry | null;
}> {
  try {
    const payload = (await response.json()) as ApiErrorPayload | string | null;
    const object = payload !== null && typeof payload === "object" ? payload : null;
    return {
      detail: getErrorDetail(payload),
      outcome:
        typeof object?.outcome === "string" && OUTCOMES.includes(object.outcome)
          ? (object.outcome as ApprovalOutcome)
          : null,
      reason: typeof object?.reason === "string" ? object.reason : null,
      retry:
        typeof object?.retry === "string" && RETRIES.includes(object.retry)
          ? (object.retry as ApprovalRetry)
          : null,
    };
  } catch {
    return { detail: null, outcome: null, reason: null, retry: null };
  }
}

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const method = init?.method ?? "GET";
  const url = `${getApiBase()}${path}`;
  const response = init === undefined ? await fetch(url) : await fetch(url, init);

  if (!response.ok) {
    const body = await parseErrorBody(response);
    throw new ApiError({
      method,
      path,
      status: response.status,
      ...body,
    });
  }

  return response.json() as Promise<T>;
}

// The queue keys its rows and controls by case_id, looks expected_path_type up in a table
// and renders the other fields as text. Each field it consumes is therefore checked here.
const CASE_TEXT_FIELDS = ["facility_id", "scenario_title", "expected_path_type", "summary"] as const;

function isCaseListItem(value: unknown): value is CaseListItem {
  return isRecord(value) && isText(value.case_id) &&
    CASE_TEXT_FIELDS.every((field) => typeof value[field] === "string");
}

export async function getCases(): Promise<CaseListItem[]> {
  const payload = await requestJson<unknown>("/cases");
  // A successful response that is not a list of distinct, well-formed cases (a proxy page
  // parsed as JSON, an error envelope, an object where text belongs, one case listed twice)
  // fails here like any other bad response, before it reaches the queue renderer. A path
  // type the queue does not know is still text, and is shown as written.
  if (!Array.isArray(payload) || !payload.every(isCaseListItem) ||
      new Set(payload.map((item) => item.case_id)).size !== payload.length) {
    throw new Error("The case list response was not in the expected format.");
  }
  return payload;
}

export type SampleCaseId = "case-001" | "case-002" | "case-003";

export function isSampleCaseId(id: string): id is SampleCaseId {
  return id === "case-001" || id === "case-002" || id === "case-003";
}

interface Presentation {
  facility_id: string;
  documents: CaseDocument[];
  retrieved_policy_sections: string[];
  facts: CaseFacts;
  findings: CaseFindings;
}

export interface SavedSample extends Presentation {
  case_id: "case-002";
  recommendation: Recommendation;
}

type StaticSample = Presentation & (
  | { case_id: "case-001"; status: "approval_requested" }
  | { case_id: "case-003"; status: "escalated"; recommendation: null }
);
export type PublicSample = SavedSample | StaticSample;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isText(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isTextList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(isText);
}

function isEvidenceList(value: unknown): value is EvidenceRef[] {
  return Array.isArray(value) && value.every((ref) =>
    isRecord(ref) && isText(ref.doc_id) && typeof ref.quote === "string"
  );
}

function hasPresentationFields(value: unknown): value is Presentation & Record<string, unknown> {
  if (!isRecord(value) || !isText(value.facility_id) ||
    !/^[a-z0-9]+(?:-[a-z0-9]+)*$/i.test(value.facility_id)) return false;
  const { documents, facts, findings } = value;
  return Array.isArray(documents) && documents.length > 0 && documents.every((doc) =>
    isRecord(doc) && isText(doc.doc_id) && isText(doc.text) &&
    typeof doc.type === "string" && ["denial_letter", "auth_request", "clinical_notes"].includes(doc.type)
  ) && new Set(documents.map((doc) => doc.doc_id)).size === documents.length &&
    isTextList(value.retrieved_policy_sections) &&
    isRecord(facts) && isText(facts.payer) && isText(facts.service_requested) &&
    isText(facts.denial_reason) && isTextList(facts.required_documents) &&
    typeof facts.confidence === "number" && Number.isFinite(facts.confidence) &&
    facts.confidence >= 0 && facts.confidence <= 1 && isEvidenceList(facts.evidence_refs) &&
    isRecord(findings) && isTextList(findings.missing_items) && isTextList(findings.conflicts) &&
    (findings.appeal_basis === null || typeof findings.appeal_basis === "string") &&
    typeof findings.should_escalate === "boolean" && isEvidenceList(findings.evidence_refs);
}

function isSample(value: unknown): value is SavedSample {
  if (!hasPresentationFields(value) || value.case_id !== "case-002") return false;
  const recommendation = value.recommendation;
  return isRecord(recommendation) && isText(recommendation.action_type) &&
    isText(recommendation.rationale) && isText(recommendation.draft_text);
}

export async function getSavedSample(caseId: "case-002" = "case-002"): Promise<SavedSample> {
  if (caseId !== "case-002") throw new Error("Sample preview unavailable.");
  const sample = await requestJson<unknown>("/demo-fallback/case-002");
  if (!isSample(sample)) throw new Error("The sample could not be displayed. Please retry.");
  // Only the top-level presentation snapshot belongs in the preview.
  return {
    case_id: sample.case_id,
    facility_id: sample.facility_id,
    documents: sample.documents,
    retrieved_policy_sections: sample.retrieved_policy_sections,
    facts: sample.facts,
    findings: sample.findings,
    recommendation: sample.recommendation,
  };
}

// The two bundled previews have reviewed, case-specific citations.
const escalationQuote = "Conflicting denial reasons require compliance review before appeal.";
const staticCitations = {
  "case-001": {
    facts: [["auth-request", "Physician order dated 04/08/2026 attached."]],
    findings: [["notes", "Physician order signed and attached."]],
  },
  "case-003": {
    facts: [["denial-letter", escalationQuote]],
    findings: [
      ["denial-letter", escalationQuote],
      ["notes", "No functional assessment completed since 02/01/2026."],
    ],
  },
} as const;

function hasStaticCitations(id: keyof typeof staticCitations, sample: Presentation): boolean {
  return (["facts", "findings"] as const).every(group => {
    const expected = staticCitations[id][group];
    const refs = sample[group].evidence_refs;
    return refs.length === expected.length && refs.every((ref, index) => {
      const [docId, quote] = expected[index];
      return ref.doc_id === docId && ref.quote === quote &&
        sample.documents.some(doc => doc.doc_id === docId && doc.text.includes(quote));
    });
  });
}

export async function getPublicPreview(caseId: SampleCaseId): Promise<PublicSample> {
  if (caseId === "case-002") return getSavedSample(caseId);
  if (!isSampleCaseId(caseId)) throw new Error("Sample preview unavailable.");
  const value: unknown = JSON.parse(caseId === "case-001" ? payerPreview : escalationPreview);
  if (hasPresentationFields(value) && value.case_id === caseId && hasStaticCitations(caseId, value)) {
    const { facility_id, documents, retrieved_policy_sections, facts, findings } = value;
    const fields = { facility_id, documents, retrieved_policy_sections, facts, findings };
    if (caseId === "case-001" && value.status === "approval_requested" && !findings.should_escalate &&
        !("recommendation" in value)) {
      return { ...fields, case_id: caseId, status: "approval_requested" };
    }
    if (caseId === "case-003" && value.status === "escalated" && findings.should_escalate && value.recommendation === null) {
      return { ...fields, case_id: caseId, status: "escalated", recommendation: null };
    }
  }
  throw new Error("The sample could not be displayed.");
}

export async function getRun(
  runId: string,
  signal?: AbortSignal
): Promise<RunStatus> {
  return requestJson<RunStatus>(
    `/runs/${runId}`,
    signal === undefined ? undefined : { signal }
  );
}

export async function postRun(caseId: string): Promise<RunStatus> {
  return requestJson<RunStatus>("/runs", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ case_id: caseId }),
  });
}

export async function postApprove(
  runId: string,
  draftText?: string,
  approvedBy?: string,
  idempotencyKey?: string
): Promise<RunStatus> {
  if (!idempotencyKey) {
    throw new Error("Approval requires an idempotency key");
  }
  return requestJson<RunStatus>(`/runs/${runId}/approve`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Idempotency-Key": idempotencyKey,
    },
    body: JSON.stringify({
      draft_text: draftText ?? null,
      approved_by: approvedBy ?? null,
    }),
  });
}

export async function getReplay(runId: string): Promise<RunStatus> {
  return requestJson<RunStatus>(`/runs/${runId}/replay`);
}

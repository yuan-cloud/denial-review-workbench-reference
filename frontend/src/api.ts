import type { CaseListItem, RunStatus, CaseDocument, CaseFacts, CaseFindings, Recommendation, EvidenceRef } from "./types";

const DEFAULT_API_BASE = "http://localhost:8000";

type ApiErrorPayload = {
  detail?: unknown;
  error?: unknown;
  message?: unknown;
};

export class ApiError extends Error {
  status: number;
  method: string;
  path: string;
  detail: string | null;

  constructor({
    method,
    path,
    status,
    detail,
  }: {
    method: string;
    path: string;
    status: number;
    detail: string | null;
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

async function parseErrorDetail(response: Response): Promise<string | null> {
  try {
    const payload = (await response.json()) as ApiErrorPayload | string | null;
    return getErrorDetail(payload);
  } catch {
    return null;
  }
}

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const method = init?.method ?? "GET";
  const url = `${getApiBase()}${path}`;
  const response = init === undefined ? await fetch(url) : await fetch(url, init);

  if (!response.ok) {
    const detail = await parseErrorDetail(response);
    throw new ApiError({
      method,
      path,
      status: response.status,
      detail,
    });
  }

  return response.json() as Promise<T>;
}

export async function getCases(): Promise<CaseListItem[]> {
  return requestJson<CaseListItem[]>("/cases");
}

export interface SavedSample {
  case_id: "case-002";
  facility_id: string;
  documents: CaseDocument[];
  retrieved_policy_sections: string[];
  facts: CaseFacts;
  findings: CaseFindings;
  recommendation: Recommendation;
}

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

function isSample(value: unknown): value is SavedSample {
  if (!isRecord(value) || value.case_id !== "case-002" || !isText(value.facility_id) ||
    !/^[a-z0-9]+(?:-[a-z0-9]+)*$/i.test(value.facility_id)) return false;
  const { documents, facts, findings, recommendation } = value;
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
    typeof findings.should_escalate === "boolean" && isEvidenceList(findings.evidence_refs) &&
    isRecord(recommendation) && isText(recommendation.action_type) &&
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

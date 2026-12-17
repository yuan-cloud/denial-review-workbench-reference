import type { PublicSample, SampleCaseId } from "./api";
import type { EvidenceRef } from "./types";

export type Judgment = "Supported" | "Contradicted" | "Not established";
export const judgments: readonly Judgment[] = ["Supported", "Contradicted", "Not established"];
export const alteredQuote = "Progress notes last updated 02/10/2026, within 30-day window.";

interface Exercise {
  caseId: SampleCaseId;
  claim: string;
  answer: Judgment;
  explanation: string;
  policy: string;
  source: string;
  group: "facts" | "findings";
  docId: string;
  docType: string;
  quote: string;
  digest: string;
}
const order = "Physician order dated 04/08/2026 attached.";
const notes = "Progress notes last updated 02/10/2026, outside 30-day window.";
const compliance = "Conflicting denial reasons require compliance review before appeal.";
const windowPolicy = "Required documentation for authorization: Signed physician order within 30 days of service. Progress notes within 30 days of service.";

const exercises: Record<SampleCaseId, Exercise> = {
  "case-001": {
    caseId: "case-001", claim: "The physician order is within 30 days of the requested service.",
    answer: "Not established",
    explanation: "The authorization request reports a physician order dated 04/08/2026. The packet does not include the order, and the requested service date is absent. One date cannot establish the interval. The payer authorization letter says “All required documentation received and verified.” It does not mention the physician order, a service date or the 30-day window, so it does not establish this interval either. Payer authorization and pending human workbench approval are separate.",
    policy: windowPolicy, source: "Authorization Request", group: "facts",
    docId: "auth-request", docType: "auth_request", quote: order,
    digest: "6eb1c17d896a255772fa55d15f351a59c49cfca84a4e7d86334fccc990acc696",
  },
  "case-002": {
    caseId: "case-002", claim: "The progress notes meet the sample’s 30-day window.",
    answer: "Contradicted",
    explanation: "The clinical notes state that their last update, 02/10/2026, is outside the 30-day window, so the packet contradicts the claim. The packet gives no service date to count from, so the interval cannot be recomputed here. This judgment rests on what the fictional record says, not on an independent calculation or clinical determination.",
    policy: windowPolicy, source: "Clinical Notes", group: "findings",
    docId: "notes", docType: "clinical_notes", quote: notes,
    digest: "8e19ff8d54d0f932ac097b402d7c1f2dd2204e06fb5ea06b584ccfe543ed8a09",
  },
  "case-003": {
    caseId: "case-003", claim: "This sample requires compliance review before an appeal.",
    answer: "Supported",
    explanation: "The denial letter states that conflicting denial reasons require compliance review before appeal, and this sample’s policy has a matching rule. The sample is escalated and has no generated appeal draft. Whether the two stated reasons are logically incompatible is a separate question, and it is not judged here.",
    policy: "Conflicting denial reasons: escalate to compliance review before acting.",
    source: "Denial Letter", group: "facts", docId: "denial-letter",
    docType: "denial_letter", quote: compliance,
    digest: "568a55a55ac84383c6223435375bff3e97282725e447e9a825a15b6db85575fa",
  },
};

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Malformed record");
  return value as Record<string, unknown>;
}
function text(value: unknown): string {
  if (typeof value !== "string" || !value.trim()) throw new Error("Malformed text");
  for (const character of value) {
    const point = character.codePointAt(0)!;
    if (point >= 0xd800 && point <= 0xdfff) throw new Error("Unpaired surrogate");
  }
  return value;
}
function list(value: unknown): unknown[] {
  if (!Array.isArray(value)) throw new Error("Malformed list");
  return value;
}
function unique(values: string[]): string[] {
  if (new Set(values).size !== values.length) throw new Error("Duplicate identity");
  return values;
}
function utf8Order(a: string, b: string): number {
  const encoder = new TextEncoder();
  const left = encoder.encode(a), right = encoder.encode(b);
  for (let i = 0; i < Math.min(left.length, right.length); i++) {
    if (left[i] !== right[i]) return left[i] - right[i];
  }
  return left.length - right.length;
}

// Arrays only: compact JSON, exact scalar text, unsigned UTF-8 ordering, no newline.
export function canonicalContext(value: unknown): string {
  const sample = record(value);
  const documents = list(sample.documents).map(value => {
    const doc = record(value);
    return [text(doc.doc_id), text(doc.type), text(doc.text)];
  });
  unique(documents.map(doc => doc[0]));
  const policies = unique(list(sample.retrieved_policy_sections).map(text));
  return JSON.stringify([
    text(sample.case_id), text(sample.facility_id),
    documents.sort((a, b) => utf8Order(a[0], b[0])),
    policies.sort(utf8Order),
  ]);
}

const required = ["signed physician order within 30 days", "progress notes within 30 days"];
const assessment = ["functional assessment within 60 days"];
const refs: Record<SampleCaseId, Record<"facts" | "findings", readonly (readonly string[])[]>> = {
  "case-001": { facts: [["auth-request", order]], findings: [["notes", "Physician order signed and attached."]] },
  "case-002": {
    facts: [["denial-letter", "Authorization denied due to insufficient supporting documentation."]],
    findings: [["notes", "No signed physician order on file as of submission date."], ["notes", notes]],
  },
  "case-003": {
    facts: [["denial-letter", compliance]],
    findings: [["denial-letter", compliance], ["notes", "No functional assessment completed since 02/01/2026."]],
  },
};
function sameStrings(value: unknown, expected: readonly string[]): boolean {
  const actual = unique(list(value).map(text));
  return actual.length === expected.length && expected.every(item => actual.includes(item));
}
function anchorFor(sample: PublicSample, caseId: SampleCaseId): EvidenceRef | null {
  const exercise = exercises[caseId];
  if (sample.case_id !== caseId || !sample.retrieved_policy_sections.includes(exercise.policy)) return null;
  for (const group of ["facts", "findings"] as const) {
    const actual = list(record(sample[group]).evidence_refs).map(value => {
      const ref = record(value);
      return { doc_id: text(ref.doc_id), quote: text(ref.quote) };
    });
    const expected = refs[caseId][group];
    if (actual.length !== expected.length ||
        expected.some(([id, quote]) => actual.filter(ref => ref.doc_id === id && ref.quote === quote).length !== 1)) return null;
  }
  const { facts, findings } = sample;
  if (!sameStrings(facts.required_documents, caseId === "case-003" ? assessment : required) ||
      !sameStrings(findings.missing_items, caseId === "case-001" ? [] : caseId === "case-002" ? required : assessment) ||
      !sameStrings(findings.conflicts, caseId === "case-003" ? ["denial cites both medical necessity and incomplete documentation"] : []) ||
      findings.should_escalate !== (caseId === "case-003") || findings.appeal_basis !== null) return null;
  if (caseId === "case-001" && (sample.case_id !== "case-001" ||
      sample.status !== "approval_requested" || "recommendation" in sample)) return null;
  if (caseId === "case-003" && (sample.case_id !== "case-003" ||
      sample.status !== "escalated" || sample.recommendation !== null)) return null;
  if (caseId === "case-002" && (sample.case_id !== "case-002" ||
      sample.recommendation?.action_type !== "request_missing_documents" ||
      ("status" in sample && sample.status !== "approval_requested"))) return null;
  if (caseId === "case-002" && (
    sample.documents.some(doc => doc.text.includes(alteredQuote)) ||
    [...facts.evidence_refs, ...findings.evidence_refs].some(ref => ref.quote.includes(alteredQuote))
  )) return null;
  const documents = sample.documents.filter(doc => doc.doc_id === exercise.docId && doc.type === exercise.docType);
  if (documents.length !== 1 || documents[0].text.split(exercise.quote).length !== 2) return null;
  return sample[exercise.group].evidence_refs.find(ref => ref.doc_id === exercise.docId && ref.quote === exercise.quote) ?? null;
}

export interface VerifiedChallenge {
  readonly sample: PublicSample;
  readonly caseId: SampleCaseId;
  readonly context: string;
}
export interface ResolvedChallenge {
  exercise: Readonly<Exercise>;
  anchor: EvidenceRef;
}

// Recheck the currently loaded object at render time AND at each trusted interaction.
export function resolveChallenge(sample: PublicSample, verified: VerifiedChallenge | null): ResolvedChallenge | null {
  try {
    if (!verified || sample !== verified.sample || canonicalContext(sample) !== verified.context) return null;
    const anchor = anchorFor(sample, verified.caseId);
    return anchor ? { exercise: exercises[verified.caseId], anchor: { ...anchor } } : null;
  } catch {
    return null;
  }
}
export async function verifyChallenge(sample: PublicSample, caseId: SampleCaseId): Promise<VerifiedChallenge | null> {
  try {
    const context = canonicalContext(sample);
    if (!anchorFor(sample, caseId) || !globalThis.crypto?.subtle) return null;
    const bytes = new TextEncoder().encode(context);
    const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
    const hex = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
    if (hex !== exercises[caseId].digest) return null;
    const verified = { sample, caseId, context };
    return resolveChallenge(sample, verified) ? verified : null;
  } catch {
    return null;
  }
}

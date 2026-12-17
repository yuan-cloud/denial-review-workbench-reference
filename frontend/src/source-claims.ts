// Sentences the public preview states on its own behalf, each with the document
// that must support it. A test (source-claims.test.ts) checks every anchor against
// the original case document, so a sentence cannot name a source that does not say it.

import type { CaseDocument } from "./types";

export type ClaimSource = "denial-letter" | "auth-request" | "notes";

export interface AttributedClaim {
  text: string;
  /** Phrases that must occur, in the named document, for the sentence to be attributed to it. */
  support: ReadonlyArray<{ source: ClaimSource; anchors: readonly string[] }>;
}

export const claims = {
  queueCase002: {
    text: "The denial letter requires a signed physician order and progress notes within 30 days. The clinical notes say no signed order is on file and the last progress note update is outside that window.",
    support: [
      { source: "denial-letter", anchors: ["signed physician order and progress notes within 30 days"] },
      { source: "notes", anchors: ["No signed physician order on file", "outside 30-day window"] },
    ],
  },
  queueCase003: {
    text: "The denial letter gives two reasons and says conflicting reasons need compliance review. No appeal draft was generated.",
    support: [{ source: "denial-letter", anchors: ["two stated reasons", "Conflicting denial reasons require compliance review"] }],
  },
  stageCase003: {
    text: "The request asks for approval of home nursing visits, and the letter says “Claim denied”. The packet does not say whether the visits have happened, so it does not establish whether this is an authorization decision or a claim decision.",
    support: [
      { source: "auth-request", anchors: ["Requesting approval for home nursing visits"] },
      { source: "denial-letter", anchors: ["Claim denied"] },
    ],
  },
  criterionCase003: {
    text: "The clinical notes say a functional assessment is overdue under criteria they attribute to the payer. No payer document in the packet states that criterion.",
    support: [{ source: "notes", anchors: ["Payer criteria requires assessment within 60 days", "Assessment overdue"] }],
  },
} as const satisfies Record<string, AttributedClaim>;

// The preview's own sentence "Payer authorized; human review pending" is read from this line of the payer letter.
export const AUTHORIZATION_QUOTE = "Authorization approved.";
export function hasPayerApprovalLetter(documents: readonly CaseDocument[]): boolean {
  const letters = documents.filter(doc => doc.doc_id === "denial-letter");
  return letters.length === 1 && letters[0].type === "denial_letter" && letters[0].text.includes(AUTHORIZATION_QUOTE);
}

export const authorizationCase001 = {
  text: "Payer authorized; human review pending",
  support: [{ source: "denial-letter", anchors: [AUTHORIZATION_QUOTE] }],
} as const satisfies AttributedClaim;

export const MISSING_MEANS =
  "Missing means the clinical notes in this packet report the requirement as unmet: the document is absent, or it falls outside the required window. The denial letter does not say which requirements are unmet.";

export const CONFIDENCE_NOT_SHOWN =
  "The sample record stores a confidence number. It is not calibrated and does not measure accuracy, so this preview does not display it.";

export const CONFLICT_SCOPE =
  "The letter lists two reasons and directs conflicting cases to compliance review. The saved findings flag this case for escalation. This sample does not judge whether the reasons contradict each other.";

// A packet that says something is attached or enclosed reports an attachment. No
// attachment is part of any synthetic packet, so none has been inspected.
const REPORTED_ATTACHMENT = /\b(attached|enclosed|included)\b/i;

export function reportsAttachment(text: string): boolean {
  return REPORTED_ATTACHMENT.test(text);
}

// Sentences, so a packet flattened onto one line reports the same attachments as the original lines.
export function reportedAttachmentLines(text: string): string[] {
  return text.split(/\r?\n|(?<=[.!?])\s+/).map(line => line.trim()).filter(line => line !== "" && reportsAttachment(line));
}

export const REPORTED_ATTACHMENT_NOTE = "Reported attachment, not inspected";

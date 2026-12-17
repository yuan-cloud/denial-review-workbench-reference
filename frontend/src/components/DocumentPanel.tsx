import { useEffect, useRef, type ReactNode } from "react";
import type { CaseDocument } from "../types";
import { reportedAttachmentLines } from "../source-claims";
import {
  formatDocumentLabel,
  palette,
  WorkbenchNotice,
  WorkbenchSectionHeading,
  WorkbenchStatusPill,
  workbenchStyles,
} from "../ui/workbench";

interface Props {
  documents: CaseDocument[];
  retrievedPolicySections: string[];
  facilityId: string;
  activeQuote: { doc_id: string; quote: string } | null;
  sample?: boolean;
  payerAuthorizationLetter?: boolean;
  onReturnToCitation?: () => void;
}

type QuoteMatch =
  | { status: "matched"; index: number; matchedQuote: string }
  | { status: "missing" };

const DOCUMENT_META: Record<
  CaseDocument["type"],
  { title: string; description: string }
> = {
  denial_letter: {
    title: "Denial Letter",
    description: "Payer determination and stated denial rationale.",
  },
  auth_request: {
    title: "Authorization Request",
    description: "Submitted service request and payer context.",
  },
  clinical_notes: {
    title: "Clinical Notes",
    description: "Supporting clinical documentation from the case packet.",
  },
};

// Public previews name a document the same way in its region title and in
// every citation that opens it. Case 001's payer letter is an authorization.
export function sampleDocumentHeading(
  doc: Pick<CaseDocument, "doc_id" | "type">,
  payerAuthorizationLetter = false
): { title: string; description: string } {
  if (payerAuthorizationLetter && doc.doc_id === "denial-letter" && doc.type === "denial_letter") {
    return { title: "Payer authorization letter", description: "The payer approved the requested visits." };
  }
  return DOCUMENT_META[doc.type] ?? { title: formatDocumentLabel(doc.doc_id), description: "" };
}

function formatFacilityLabel(facilityId: string): string {
  return facilityId
    .split("-")
    .map((part) =>
      part.length === 1 ? part.toUpperCase() : part[0].toUpperCase() + part.slice(1)
    )
    .join(" ");
}

function findQuoteMatch(text: string, quote: string, sample = false): QuoteMatch {
  if (sample && !quote.trim()) return { status: "missing" };
  let idx = text.indexOf(quote);
  let matchedQuote = quote;

  if (idx === -1 && !sample) {
    idx = text.toLowerCase().indexOf(quote.toLowerCase());
    if (idx !== -1) {
      matchedQuote = text.slice(idx, idx + quote.length);
    }
  }

  if (idx === -1) {
    return { status: "missing" };
  }

  return { status: "matched", index: idx, matchedQuote };
}

function highlightText(text: string, match: QuoteMatch): ReactNode {
  if (match.status === "missing") {
    return text;
  }

  return (
    <>
      {text.slice(0, match.index)}
      <mark style={{ backgroundColor: palette.highlight }}>{match.matchedQuote}</mark>
      {text.slice(match.index + match.matchedQuote.length)}
    </>
  );
}

export default function DocumentPanel({
  documents,
  retrievedPolicySections,
  facilityId,
  activeQuote,
  sample = false,
  payerAuthorizationLetter = false,
  onReturnToCitation,
}: Props) {
  const noticeRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!sample || !activeQuote) return;
    const target = document.getElementById(`doc-${activeQuote.doc_id}`) ?? noticeRef.current;
    target?.focus();
    target?.scrollIntoView?.({ block: "nearest" });
  }, [activeQuote, sample]);
  const policyPackLabel = facilityId ? formatFacilityLabel(facilityId) : null;
  const activeDocument = activeQuote
    ? documents.find((doc) => doc.doc_id === activeQuote.doc_id) ?? null
    : null;
  function documentMeta(doc: CaseDocument) {
    return sample ? sampleDocumentHeading(doc, payerAuthorizationLetter) : DOCUMENT_META[doc.type];
  }
  const activeDocumentMeta = activeDocument
    ? documentMeta(activeDocument)
    : null;
  const activeMatch =
    activeDocument && activeQuote
      ? findQuoteMatch(activeDocument.text, activeQuote.quote, sample)
      : null;
  const returnButton = sample && onReturnToCitation && (
    <button type="button" onClick={onReturnToCitation}>Return to citation</button>
  );
  const policySectionCount = retrievedPolicySections.length;

  return (
    <div>
      <WorkbenchSectionHeading
        className={sample ? "sample-documents-header" : undefined}
        title="Documents"
        description={sample ? "Synthetic source documents with sample policy excerpts." : "Human-readable source packet with linked policy excerpts."}
        sticky
        badge={
          <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
            {policyPackLabel ? (
              <WorkbenchStatusPill tone="neutral">{policyPackLabel}</WorkbenchStatusPill>
            ) : null}
            {policySectionCount > 0 ? (
              <WorkbenchStatusPill tone="neutral">
                {policySectionCount} policy excerpt{policySectionCount === 1 ? "" : "s"}
              </WorkbenchStatusPill>
            ) : null}
          </div>
        }
      />

      <div ref={noticeRef} role="status" aria-live="polite" aria-atomic="true" tabIndex={-1}>
      {activeQuote && !activeDocument ? (
        <WorkbenchNotice tone="warning">
          {sample ? "Cited source not in this sample" : "Cited source not in this case"}
        </WorkbenchNotice>
      ) : activeQuote && activeDocumentMeta ? (
        <div style={{ marginBottom: 12 }}>
          <WorkbenchNotice
            title={`Evidence focus: ${activeDocumentMeta.title}`}
            // Public preview: a status message in plain text colour, so it is not read as a link.
            tone={activeMatch?.status === "missing" ? "warning" : sample ? "neutral" : "primary"}
          >
            <div style={{ display: "grid", gap: 6 }}>
              <div>
                {sample
                  ? activeMatch?.status === "missing"
                    ? "Quote not found in sample source; inspect manually"
                    : "Quote located in sample source text"
                  : activeMatch?.status === "missing"
                  ? "Jumped to the cited source, but the quoted text was not found verbatim. Review the source text manually below."
                  : "Jumped to the cited source. The referenced text is highlighted in the document below."}
              </div>
              {sample ? (
                <div className="sample-notice-quote">
                  Evidence quote: &ldquo;{activeQuote.quote}&rdquo;
                </div>
              ) : (
                <div style={{ ...workbenchStyles.mono, fontSize: 11 }}>
                  Evidence quote: "{activeQuote.quote}"
                </div>
              )}
            </div>
          </WorkbenchNotice>
        </div>
      ) : null}
      </div>

      {activeQuote && !activeDocument && returnButton}

      <div style={workbenchStyles.stack}>
        {documents.map((doc) => {
          const docMeta = documentMeta(doc);
          const isActive = activeQuote?.doc_id === doc.doc_id;
          const quoteMatch =
            isActive && activeQuote ? findQuoteMatch(doc.text, activeQuote.quote, sample) : null;
          const quoteMissing = quoteMatch?.status === "missing";

          return (
            <section
              key={doc.doc_id}
              id={`doc-${doc.doc_id}`}
              tabIndex={sample ? -1 : undefined}
              aria-labelledby={`doc-title-${doc.doc_id}`}
              style={{
                border: `1px solid ${isActive ? palette.borderStrong : palette.border}`,
                borderRadius: 12,
                background: isActive ? palette.surfaceMuted : palette.surface,
                boxShadow: "0 1px 2px rgba(16, 24, 40, 0.04)",
                padding: 14,
              }}
            >
              <div
                style={{
                  display: "flex",
                  alignItems: "flex-start",
                  justifyContent: "space-between",
                  gap: 12,
                  marginBottom: 12,
                }}
              >
                <div style={{ minWidth: 0 }}>
                  <div style={workbenchStyles.eyebrow}>Case document</div>
                  <h3 id={`doc-title-${doc.doc_id}`} style={{ ...workbenchStyles.title, margin: "6px 0 0", fontSize: 16 }}>
                    {docMeta.title}
                  </h3>
                  <div style={{ ...workbenchStyles.description, marginTop: 4 }}>
                    {docMeta.description}
                  </div>
                </div>
                {isActive ? (
                  <WorkbenchStatusPill tone={quoteMissing ? "warning" : "primary"}>
                    {quoteMissing ? "Review quote" : "Evidence focus"}
                  </WorkbenchStatusPill>
                ) : null}
              </div>

              {quoteMissing ? (
                <div style={{ marginBottom: 12 }}>
                  <WorkbenchNotice tone="warning">
                    The cited quote could not be matched exactly in this source. The
                    document text is unchanged so you can review the original wording.
                  </WorkbenchNotice>
                </div>
              ) : null}

              <div
                className={sample ? "sample-source-text" : undefined}
                style={sample ? { whiteSpace: "pre-wrap" } : {
                  fontSize: 14,
                  lineHeight: 1.65,
                  whiteSpace: "pre-wrap",
                }}
              >
                {isActive && quoteMatch ? highlightText(doc.text, quoteMatch) : doc.text}
              </div>
              {sample && reportedAttachmentLines(doc.text).length > 0 && (
                <p className="sample-reported-note">
                  This document reports an attachment ({reportedAttachmentLines(doc.text).map(line => `\u201c${line}\u201d`).join(", ")}).
                  No attachment is part of this packet, so none was inspected.
                </p>
              )}
              {isActive && returnButton}
            </section>
          );
        })}
      </div>

      {retrievedPolicySections.length > 0 && (
        <div style={workbenchStyles.dividerTop}>
          <WorkbenchSectionHeading
            title={sample ? "Policy excerpts saved with this sample" : "Policy Excerpts"}
            description={
              sample ? undefined : policyPackLabel
                ? `Retrieved policy text from the ${policyPackLabel} pack.`
                : "Retrieved policy text from the active facility pack."
            }
          />
          <div style={workbenchStyles.stack}>
            {retrievedPolicySections.map((section, i) => (
              <div
                key={i}
                className={sample ? "sample-policy-text" : undefined}
                style={sample ? { whiteSpace: "pre-wrap" } : { fontSize: 13, lineHeight: 1.55, whiteSpace: "pre-wrap" }}
              >
                <section
                  style={{
                    border: `1px solid ${palette.border}`,
                    borderRadius: 12,
                    background: palette.surfaceMuted,
                    padding: 14,
                  }}
                >
                  <div style={{ ...workbenchStyles.label, marginBottom: 8 }}>
                    Policy excerpt {i + 1}
                  </div>
                  {section}
                </section>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

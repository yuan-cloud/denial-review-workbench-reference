import type { CaseDocument, CaseFacts, CaseFindings } from "../types";
import {
  formatDocumentLabel,
  palette,
  WorkbenchNotice,
  WorkbenchSectionHeading,
  workbenchStyles,
} from "../ui/workbench";

interface Props {
  sample?: boolean;
  timingUnverified?: boolean;
  clinicalNotes?: CaseDocument;
  notesByRequirement?: ReadonlyMap<string, string>;
  facts: CaseFacts | null;
  findings: CaseFindings | null;
  onCitationOrigin?: (button: HTMLButtonElement) => void;
  onEvidenceClick: (docId: string, quote: string) => void;
}

export default function GapAnalysisTable({ sample = false, facts, findings, onEvidenceClick, onCitationOrigin, clinicalNotes, notesByRequirement, timingUnverified = false }: Props) {
  if (!facts || !findings) {
    return (
      <div style={{ marginBottom: 20 }}>
        <WorkbenchSectionHeading
          title="Gap Analysis"
          description="Required-document coverage against the analyzed case packet."
        />
        <WorkbenchNotice tone="neutral">
          Pending gap analysis.
        </WorkbenchNotice>
      </div>
    );
  }

  const citations = findings.evidence_refs.map((ref, i) => (
    <button
      key={i}
      className={sample ? "sample-citation" : undefined}
      onClick={(event) => {
        onCitationOrigin?.(event.currentTarget);
        onEvidenceClick(ref.doc_id, ref.quote);
      }}
      style={sample ? undefined : {
        display: "block",
        width: "100%",
        textAlign: "left",
        background: "none",
        border: "none",
        padding: "4px 0",
        fontSize: 12,
        lineHeight: 1.45,
        color: palette.textMuted,
        cursor: "pointer",
      }}
    >
      <span className={sample ? "sample-source-label" : undefined}
        style={sample ? undefined : { color: palette.link, fontWeight: 500 }}>
        [{formatDocumentLabel(ref.doc_id)}]
      </span>{" "}
      <span>&ldquo;{ref.quote}&rdquo;</span>
    </button>
  ));

  const rows = facts.required_documents.map((req) => {
    const isMissing = findings.missing_items.some(
      (m) => m.toLowerCase() === req.toLowerCase()
    );
    const quote = notesByRequirement?.get(req);
    const citationIndex = isMissing && quote && clinicalNotes
      ? findings.evidence_refs.findIndex(ref =>
          ref.doc_id === clinicalNotes.doc_id && ref.quote === quote && clinicalNotes.text.includes(ref.quote))
      : -1;
    return { requirement: req, present: !isMissing, citationIndex };
  });
  const claims = rows.map(row => row.citationIndex);
  const assigned = new Set(claims.filter(i => i >= 0 && claims.indexOf(i) === claims.lastIndexOf(i)));
  const remainingCitations = citations.filter((_, i) => !assigned.has(i));

  return (
    <div style={{ marginBottom: 20 }}>
      <WorkbenchSectionHeading
        title="Gap Analysis"
        description="Required-document coverage against the analyzed case packet."
      />

      {rows.length === 0 ? (
        <div style={{ fontSize: 13, ...workbenchStyles.subdued, padding: "8px 0" }}>
          No document requirements identified.
        </div>
      ) : (
        <table style={workbenchStyles.denseTable}>
          <thead>
            <tr style={workbenchStyles.denseTableHead}>
              <th style={workbenchStyles.denseTableHeaderCell}>Requirement</th>
              <th
                style={{
                  ...workbenchStyles.denseTableHeaderCell,
                  textAlign: "center",
                  width: 90,
                }}
              >
                Status
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) => (
              <tr key={`${row.requirement}:${i}`}>
                <td style={workbenchStyles.denseTableCell}>
                  <span>{row.requirement}</span>
                  {assigned.has(row.citationIndex) && citations[row.citationIndex]}
                  {sample && timingUnverified && row.requirement === "progress notes within 30 days" &&
                    !findings.evidence_refs.some(ref => /progress notes/i.test(ref.quote)) &&
                    <p className="sample-no-citation">No citation recorded for this progress-notes requirement.</p>}
                </td>
                <td
                  style={{
                    ...workbenchStyles.denseTableCell,
                    textAlign: "center",
                  }}
                >
                  {row.present && timingUnverified ? (
                    <span>Timing not established</span>
                  ) : row.present ? (
                    <span style={{ color: palette.success, fontWeight: 600 }}>Present</span>
                  ) : (
                    <span style={{ color: palette.danger, fontWeight: 600 }}>Missing</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {findings.conflicts.length > 0 && (
        <div
          style={{
            marginTop: 10,
            padding: "8px 10px",
            borderLeft: `3px solid ${palette.danger}`,
          }}
        >
          <div
            style={{
              fontSize: 11,
              fontWeight: 700,
              textTransform: "uppercase",
              letterSpacing: "0.04em",
              color: palette.danger,
              marginBottom: 4,
            }}
          >
            Conflicts
          </div>
          {findings.conflicts.map((c, i) => (
            <div
              key={i}
              style={{
                fontSize: 13,
                color: palette.danger,
                lineHeight: 1.45,
                marginTop: i > 0 ? 4 : 0,
              }}
            >
              {c}
            </div>
          ))}
        </div>
      )}

      {findings.appeal_basis && (
        <div
          style={{
            marginTop: 10,
            padding: "8px 10px",
            borderLeft: `3px solid ${palette.link}`,
          }}
        >
          <div
            style={{
              fontSize: 11,
              fontWeight: 700,
              textTransform: "uppercase",
              letterSpacing: "0.04em",
              color: palette.primary,
              marginBottom: 4,
            }}
          >
            Appeal Basis
          </div>
          <div style={{ fontSize: 13, color: palette.text, lineHeight: 1.45 }}>
            {findings.appeal_basis}
          </div>
        </div>
      )}

      {remainingCitations.length > 0 && (
        <div style={{ marginTop: 8 }} role={sample || notesByRequirement ? "group" : undefined}
          aria-label={sample || notesByRequirement ? "Gap analysis evidence" : undefined}>
          <div className={sample ? "sample-evidence-label" : undefined}
            style={sample ? undefined : { ...workbenchStyles.label, marginBottom: 4 }}>{sample ? "Evidence for gap analysis" : "Evidence"}</div>
          <div style={{ display: "grid", gap: 2 }}>
            {remainingCitations}
          </div>
        </div>
      )}
    </div>
  );
}

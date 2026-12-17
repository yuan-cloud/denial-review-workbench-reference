import { useId } from "react";
import type { CaseDocument, CaseFacts, CaseFindings } from "../types";
import SampleCitation from "./SampleCitation";
import { CONFLICT_SCOPE, MISSING_MEANS } from "../source-claims";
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
  /** Public preview: the title of the document region a citation opens. */
  sourceLabel?: (docId: string) => string;
}

export default function GapAnalysisTable({ sample = false, facts, findings, onEvidenceClick, onCitationOrigin, clinicalNotes, notesByRequirement, timingUnverified = false, sourceLabel }: Props) {
  const tableId = useId();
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

  const sampleCitation = (i: number, describedBy?: string) => {
    const ref = findings.evidence_refs[i];
    return (
      <SampleCitation
        key={i}
        label={(sourceLabel ?? formatDocumentLabel)(ref.doc_id)}
        quote={ref.quote}
        describedBy={describedBy}
        onActivate={(origin) => {
          onCitationOrigin?.(origin);
          onEvidenceClick(ref.doc_id, ref.quote);
        }}
      />
    );
  };
  const citations = findings.evidence_refs.map((ref, i) => sample ? sampleCitation(i) : (
    <button
      key={i}
      onClick={(event) => {
        onCitationOrigin?.(event.currentTarget);
        onEvidenceClick(ref.doc_id, ref.quote);
      }}
      style={{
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
      <span style={{ color: palette.link, fontWeight: 500 }}>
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
  const status = (row: (typeof rows)[number]) => row.present && timingUnverified ? (
    <span>Timing not established</span>
  ) : row.present ? (
    <span style={{ color: palette.success, fontWeight: 600 }}>Present</span>
  ) : (
    <span style={{ color: palette.danger, fontWeight: 600 }}>Missing</span>
  );
  // Public preview: what each status shown in the table means for this packet.
  const legendId = `${tableId}-legend`;
  const explainMissing = sample && rows.some(row => !row.present);
  const explainTiming = sample && timingUnverified && rows.some(row => row.present);
  const legend = explainMissing || explainTiming;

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
        <table style={workbenchStyles.denseTable} aria-describedby={legend ? legendId : undefined}>
          <thead>
            <tr style={workbenchStyles.denseTableHead}>
              <th style={workbenchStyles.denseTableHeaderCell}>Requirement</th>
              <th
                style={{
                  ...workbenchStyles.denseTableHeaderCell,
                  textAlign: "center",
                  width: sample ? undefined : 90,
                }}
                className={sample ? "sample-status-column" : undefined}
              >
                Status
              </th>
            </tr>
          </thead>
          {sample ? rows.map((row, i) => {
            // A requirement and what is recorded under it form one row group. The citation has
            // its own full-width row, inside its own cell, and names the requirement it belongs to.
            const requirementId = `${tableId}-requirement-${i}`;
            const citation = assigned.has(row.citationIndex) ? sampleCitation(row.citationIndex, requirementId) : null;
            const unrecorded = timingUnverified && row.requirement === "progress notes within 30 days" &&
              !findings.evidence_refs.some(ref => /progress notes/i.test(ref.quote));
            const detail = citation !== null || unrecorded;
            const joined = detail ? { borderBottom: "none", paddingBottom: 0 } : undefined;
            return (
              <tbody key={`${row.requirement}:${i}`}>
                <tr>
                  <td id={requirementId} style={{ ...workbenchStyles.denseTableCell, ...joined }}>
                    <span className="sample-sentence">{row.requirement}</span>
                  </td>
                  <td style={{ ...workbenchStyles.denseTableCell, ...joined, textAlign: "center" }}>
                    {status(row)}
                  </td>
                </tr>
                {detail && (
                  <tr>
                    <td colSpan={2} style={{ ...workbenchStyles.denseTableCell, paddingTop: 0 }}>
                      {citation}
                      {unrecorded && <p className="sample-no-citation">No citation recorded for this progress-notes requirement.</p>}
                    </td>
                  </tr>
                )}
              </tbody>
            );
          }) : (
          <tbody>
            {rows.map((row, i) => (
              <tr key={`${row.requirement}:${i}`}>
                <td style={workbenchStyles.denseTableCell}>
                  <span>{row.requirement}</span>
                  {assigned.has(row.citationIndex) && citations[row.citationIndex]}
                </td>
                <td
                  style={{
                    ...workbenchStyles.denseTableCell,
                    textAlign: "center",
                  }}
                >
                  {status(row)}
                </td>
              </tr>
            ))}
          </tbody>
          )}
        </table>
      )}

      {legend && (
        <div id={legendId} className="sample-gap-legend">
          {explainMissing && <p>{MISSING_MEANS}</p>}
          {explainTiming && <p>Timing not established means the document is recorded as present, but the packet gives no service date to check the window against.</p>}
        </div>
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
            {sample ? (findings.conflicts.length === 1 ? "Recorded finding" : "Recorded findings") : "Conflicts"}
          </div>
          {findings.conflicts.map((c, i) => (
            <div
              key={i}
              className={sample ? "sample-sentence" : undefined}
              style={{
                fontSize: "var(--drw-callout-size, 13px)",
                color: palette.danger,
                lineHeight: 1.45,
                marginTop: i > 0 ? 4 : 0,
              }}
            >
              {c}
            </div>
          ))}
          {sample && <p className="sample-conflict-scope">{CONFLICT_SCOPE}</p>}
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
          <div style={{ fontSize: "var(--drw-callout-size, 13px)", color: palette.text, lineHeight: 1.45 }}>
            {findings.appeal_basis}
          </div>
        </div>
      )}

      {remainingCitations.length > 0 && (
        <div style={{ marginTop: 8 }} role={sample || notesByRequirement ? "group" : undefined}
          aria-labelledby={sample ? `${tableId}-citations` : undefined}
          aria-label={!sample && notesByRequirement ? "Gap analysis evidence" : undefined}>
          <div id={sample ? `${tableId}-citations` : undefined} className={sample ? "sample-evidence-label" : undefined}
            style={sample ? undefined : { ...workbenchStyles.label, marginBottom: 4 }}>
            {sample ? `${remainingCitations.length === 1 ? "Citation" : "Citations"} recorded for the gap analysis` : "Evidence"}</div>
          {sample && <p className="sample-evidence-scope">
            Recorded for the analysis as a group, not matched to a single requirement.
          </p>}
          <div style={{ display: "grid", gap: 2 }}>
            {remainingCitations}
          </div>
        </div>
      )}
    </div>
  );
}

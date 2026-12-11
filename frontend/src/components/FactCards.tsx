import { useId } from "react";
import type { CaseFacts } from "../types";
import SampleCitation from "./SampleCitation";
import {
  formatDocumentLabel,
  palette,
  WorkbenchField,
  WorkbenchNotice,
  WorkbenchSectionHeading,
  workbenchStyles,
} from "../ui/workbench";

interface Props {
  payerAuthorization?: boolean;
  facts: CaseFacts | null;
  onCitationOrigin?: (button: HTMLButtonElement) => void;
  onEvidenceClick: (docId: string, quote: string) => void;
  sampleDescription?: string;
  /** Public preview: the title of the document region a citation opens. */
  sourceLabel?: (docId: string) => string;
  /** Public preview: the case's document texts, used to check displayed facts. */
  sourceTexts?: readonly string[];
  /** Public preview: moves the reader to the source documents. */
  onBrowseSources?: () => void;
}

export const PAYER_NOT_STATED = "Not stated in these documents";

// Letter case and line wrapping differ between a packet and its extracted facts.
const comparable = (text: string) => text.replace(/\s+/g, " ").trim().toLowerCase();
function isStatedIn(value: string, texts: readonly string[]): boolean {
  const needle = comparable(value);
  return needle !== "" && texts.some(text => comparable(text).includes(needle));
}

function confidenceColor(confidence: number): string {
  if (confidence >= 0.8) return palette.success;
  if (confidence >= 0.7) return palette.warning;
  return palette.danger;
}

function confidenceBg(confidence: number): string {
  if (confidence >= 0.8) return palette.successSoft;
  if (confidence >= 0.7) return palette.warningSoft;
  return palette.dangerSoft;
}

function confidenceLabel(confidence: number): string {
  if (confidence >= 0.8) return "High";
  if (confidence >= 0.7) return "Medium";
  return "Low";
}

export default function FactCards({ facts, onEvidenceClick, onCitationOrigin, sampleDescription, payerAuthorization = false, sourceLabel, sourceTexts, onBrowseSources }: Props) {
  const citationsId = useId();
  if (!facts) {
    return (
      <div style={{ marginBottom: 20 }}>
        <WorkbenchSectionHeading
          title="Extracted Facts"
          description={sampleDescription ?? "Structured outputs from the first model pass."}
        />
        <WorkbenchNotice tone="neutral">
          Pending fact extraction.
        </WorkbenchNotice>
      </div>
    );
  }

  const pct = (facts.confidence * 100).toFixed(0) + "%";
  // A public preview names a payer only when the packet itself names it.
  const payerStated = !sourceTexts || isStatedIn(facts.payer, sourceTexts);
  const payer = sampleDescription && !payerStated ? PAYER_NOT_STATED : facts.payer;

  return (
    <div style={{ marginBottom: 20 }}>
      <WorkbenchSectionHeading
        title="Extracted Facts"
        description={sampleDescription ?? "Structured outputs from the first model pass."}
        sticky={!sampleDescription}
      />

      <div style={{ ...workbenchStyles.cardGrid, marginBottom: 12 }}>
        <Card label="Payer" value={payer} />
        <Card label="Service" value={facts.service_requested} />
        <Card label={sampleDescription && payerAuthorization ? "Authorization status" : "Denial Reason"}
          value={sampleDescription && payerAuthorization ? "Payer authorized; human review pending" : facts.denial_reason} />
        {sampleDescription ? <div className="sample-confidence">
          <span>{pct}</span> · Precomputed confidence
          <p>Confidence is a precomputed sample value, not measured accuracy.</p>
        </div> : <WorkbenchField
          label="Confidence"
          style={{ background: confidenceBg(facts.confidence) }}
        >
          <div style={{ display: "flex", alignItems: "baseline", gap: 6 }}>
            <span
              style={{
                fontSize: 18,
                fontWeight: 700,
                color: confidenceColor(facts.confidence),
              }}
            >
              {pct}
            </span>
            <span
              style={{
                fontSize: 12,
                fontWeight: 600,
                color: confidenceColor(facts.confidence),
              }}
            >
              {confidenceLabel(facts.confidence)}
            </span>
          </div>
        </WorkbenchField>}
      </div>

      {facts.evidence_refs.length > 0 && (
        <div style={{ marginTop: 4 }} role={sampleDescription ? "group" : undefined}
          aria-labelledby={sampleDescription ? citationsId : undefined}>
          <div id={sampleDescription ? citationsId : undefined} className={sampleDescription ? "sample-evidence-label" : undefined}
            style={sampleDescription ? undefined : { ...workbenchStyles.label, marginBottom: 4 }}>
            {sampleDescription ? `${facts.evidence_refs.length === 1 ? "Citation" : "Citations"} recorded for the extracted facts` : "Evidence"}</div>
          {/* A recorded reference belongs to the extraction as a whole. It is not shown as
              support for a particular card. */}
          {sampleDescription && <p className="sample-evidence-scope">
            Recorded for the facts as a group, not as support for each one. To check a fact, read the source documents.
          </p>}
          <div style={{ display: "grid", gap: 2 }}>
            {facts.evidence_refs.map((ref, i) => sampleDescription ? (
              <SampleCitation
                key={i}
                label={(sourceLabel ?? formatDocumentLabel)(ref.doc_id)}
                quote={ref.quote}
                onActivate={(origin) => {
                  onCitationOrigin?.(origin);
                  onEvidenceClick(ref.doc_id, ref.quote);
                }}
              />
            ) : (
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
                  {formatDocumentLabel(ref.doc_id)}
                </span>
                {": "}
                <span>&ldquo;{ref.quote}&rdquo;</span>
              </button>
            ))}
          </div>
          {sampleDescription && onBrowseSources && (
            <button type="button" className="sample-browse-sources" onClick={onBrowseSources}>Go to source documents</button>
          )}
        </div>
      )}
    </div>
  );
}

function Card({ label, value }: { label: string; value: string }) {
  return <WorkbenchField label={label}>{value}</WorkbenchField>;
}

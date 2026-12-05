import type { CaseFacts } from "../types";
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

export default function FactCards({ facts, onEvidenceClick, onCitationOrigin, sampleDescription, payerAuthorization = false }: Props) {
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

  return (
    <div style={{ marginBottom: 20 }}>
      <WorkbenchSectionHeading
        title="Extracted Facts"
        description={sampleDescription ?? "Structured outputs from the first model pass."}
        sticky={!sampleDescription}
      />

      <div style={{ ...workbenchStyles.cardGrid, marginBottom: 12 }}>
        <Card label="Payer" value={facts.payer} />
        <Card label="Service" value={facts.service_requested} />
        <Card label={sampleDescription && payerAuthorization ? "Authorization status" : "Denial Reason"}
          value={sampleDescription && payerAuthorization ? "Payer authorized; human review pending" : facts.denial_reason} />
        {sampleDescription ? <div>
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
          aria-label={sampleDescription ? "Extracted facts evidence" : undefined}>
          <div className={sampleDescription ? "sample-evidence-label" : undefined}
            style={sampleDescription ? undefined : { ...workbenchStyles.label, marginBottom: 4 }}>{sampleDescription ? "Evidence for extracted facts" : "Evidence"}</div>
          <div style={{ display: "grid", gap: 2 }}>
            {facts.evidence_refs.map((ref, i) => (
              <button
                key={i}
                className={sampleDescription ? "sample-citation" : undefined}
                onClick={(event) => {
                  onCitationOrigin?.(event.currentTarget);
                  onEvidenceClick(ref.doc_id, ref.quote);
                }}
                style={sampleDescription ? undefined : {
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
                <span className={sampleDescription ? "sample-source-label" : undefined}
                  style={sampleDescription ? undefined : { color: palette.link, fontWeight: 500 }}>
                  {formatDocumentLabel(ref.doc_id)}
                </span>
                {": "}
                <span>&ldquo;{ref.quote}&rdquo;</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function Card({ label, value }: { label: string; value: string }) {
  return <WorkbenchField label={label}>{value}</WorkbenchField>;
}

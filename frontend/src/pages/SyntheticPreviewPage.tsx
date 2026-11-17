import { useEffect, useRef, useState } from "react";
import { ApiError, getSavedSample, type SavedSample } from "../api";
import type { EvidenceRef } from "../types";
import DocumentPanel from "../components/DocumentPanel";
import FactCards from "../components/FactCards";
import GapAnalysisTable from "../components/GapAnalysisTable";
import ReadOnlyRecommendation from "../components/ReadOnlyRecommendation";
import { WorkbenchButton, WorkbenchNotice, WorkbenchPanel, WorkbenchScreen } from "../ui/workbench";

export default function SyntheticPreviewPage({ onBack }: { onBack: () => void }) {
  const [sample, setSample] = useState<SavedSample | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [activeQuote, setActiveQuote] = useState<EvidenceRef | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => { heading.current?.focus(); }, []);
  useEffect(() => {
    let current = true;
    setError(null);
    setSample(null);
    getSavedSample("case-002").then((value) => {
      if (current) setSample(value);
    }).catch((reason: unknown) => {
      if (current) setError(reason instanceof ApiError && reason.status === 404
        ? "This sample is temporarily unavailable. Please retry."
        : "The sample could not be loaded. Please retry.");
    });
    return () => { current = false; };
  }, [attempt]);

  const showEvidence = (doc_id: string, quote: string) => setActiveQuote({ doc_id, quote });

  return (
    <WorkbenchScreen>
      <main style={{ display: "grid", gap: 16, minWidth: 0, overflowWrap: "anywhere" }}>
        <WorkbenchNotice>Synthetic example · Read-only · No live AI analysis</WorkbenchNotice>
        <div>
          <WorkbenchButton onClick={onBack}>Back to case queue</WorkbenchButton>
          <h1 ref={heading} tabIndex={-1}>Case 002: Missing documentation (sample)</h1>
          <p>A checked-in synthetic demonstration fixture. Inspect the source excerpts and example next action.</p>
        </div>
        {!sample && !error && <div role="status">Loading sample…</div>}
        {error && <div role="alert">
          <WorkbenchNotice tone="warning">{error}</WorkbenchNotice>
          <WorkbenchButton onClick={() => setAttempt((value) => value + 1)}>Retry</WorkbenchButton>
        </div>}
        {sample && <>
          <p role="status">{sample.documents.length} synthetic documents · {sample.findings.missing_items.length} missing items</p>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 360px), 1fr))", gap: 16, minWidth: 0 }}>
            <WorkbenchPanel style={{ minWidth: 0 }}>
              <DocumentPanel sample documents={sample.documents} facilityId={sample.facility_id}
                retrievedPolicySections={sample.retrieved_policy_sections} activeQuote={activeQuote} />
            </WorkbenchPanel>
            <WorkbenchPanel style={{ minWidth: 0 }}>
              <p>Confidence is a precomputed sample value, not measured accuracy.</p>
              <FactCards facts={sample.facts} onEvidenceClick={showEvidence}
                sampleDescription="Structured facts from this synthetic sample." />
              <GapAnalysisTable facts={sample.facts} findings={sample.findings} onEvidenceClick={showEvidence} />
              <ReadOnlyRecommendation recommendation={sample.recommendation} />
            </WorkbenchPanel>
          </div>
        </>}
        <footer>Educational demonstration using fictional data. No real patient information, approval action or persisted audit replay is performed here.</footer>
      </main>
    </WorkbenchScreen>
  );
}

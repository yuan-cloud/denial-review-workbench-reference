import { useEffect, useRef, useState } from "react";
import { ApiError, getPublicPreview, type PublicSample, type SampleCaseId } from "../api";
import type { EvidenceRef } from "../types";
import EvidenceChallenge from "../components/EvidenceChallenge";
import { resolveChallenge, verifyChallenge, type VerifiedChallenge } from "../evidence-challenges";
import DocumentPanel from "../components/DocumentPanel";
import FactCards from "../components/FactCards";
import GapAnalysisTable from "../components/GapAnalysisTable";
import ReadOnlyRecommendation from "../components/ReadOnlyRecommendation";
import { WorkbenchButton, WorkbenchNotice, WorkbenchPanel, WorkbenchScreen } from "../ui/workbench";

const titles = {
  "case-001": "Case 001: Payer authorization (sample)",
  "case-002": "Case 002: Missing documentation (sample)",
  "case-003": "Case 003: Escalation (sample)",
};

const outcomes = {
  "case-001": ["Payer authorization received", "The payer authorized the visits. Human workbench approval is pending. The packet gives order and note dates, but no service date to verify the 30-day window."],
  "case-002": ["Supporting documentation is missing", "Inspect the two missing items and the example next action below."],
  "case-003": ["Escalated for compliance review", "No appeal draft was generated. This sample’s policy requires compliance review before an appeal when denial reasons conflict. The payer cites both medical necessity and incomplete documentation. The required functional assessment is overdue."],
};

const case002Notes = new Map([
  ["signed physician order within 30 days", "No signed physician order on file as of submission date."],
  ["progress notes within 30 days", "Progress notes last updated 02/10/2026, outside 30-day window."],
]);

interface Props {
  caseId?: SampleCaseId;
  onBack: () => void;
}

export default function SyntheticPreviewPage({ caseId = "case-002", onBack }: Props) {
  return <Preview key={caseId} caseId={caseId} onBack={onBack} />;
}

function Preview({ caseId, onBack }: Required<Props>) {
  const [sample, setSample] = useState<PublicSample | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [activeQuote, setActiveQuote] = useState<EvidenceRef | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const citation = useRef<HTMLButtonElement | null>(null);
  const challengeToggle = useRef<HTMLButtonElement>(null);
  const [challengeOpen, setChallengeOpen] = useState(false);

  useEffect(() => { heading.current?.focus(); }, []);
  useEffect(() => {
    let current = true;
    setError(null);
    setSample(null);
    getPublicPreview(caseId).then((value) => {
      if (current) setSample(value);
    }).catch((reason: unknown) => {
      if (current) setError(reason instanceof ApiError && reason.status === 404
        ? "This sample is temporarily unavailable. Please retry."
        : "The sample could not be loaded. Please retry.");
    });
    return () => { current = false; };
  }, [caseId, attempt]);

  const showEvidence = (doc_id: string, quote: string) => setActiveQuote({ doc_id, quote });
  const rememberCitation = (button: HTMLButtonElement) => { citation.current = button; };
  const [outcome, detail] = outcomes[caseId];

  return (
    <WorkbenchScreen>
      <div className="public-preview">
        <a className="sample-skip" href="#preview-heading" onClick={event => {
          event.preventDefault();
          heading.current?.focus();
        }}>Skip to case preview</a>
        <main style={{ display: "grid", gap: 16, minWidth: 0 }}>
          <WorkbenchNotice>Synthetic example · Read-only · No live AI analysis</WorkbenchNotice>
          <div>
            <WorkbenchButton touchTarget onClick={onBack}>Back to case queue</WorkbenchButton>
            <h1 id="preview-heading" ref={heading} tabIndex={-1}>{titles[caseId]}</h1>
          </div>
          {!sample && !error && <div role="status">Loading sample…</div>}
          {error && <div role="alert">
            <WorkbenchNotice tone="warning">{error}</WorkbenchNotice>
            <WorkbenchButton touchTarget onClick={() => setAttempt(value => value + 1)}>Retry</WorkbenchButton>
          </div>}
          {sample && <>
            <section aria-labelledby="sample-outcome">
              <h2 id="sample-outcome">{outcome}</h2>
              <p>{detail}</p>
              <p role="status">{sample.documents.length} synthetic documents{caseId !== "case-001" && ` · ${sample.findings.missing_items.length} missing item${sample.findings.missing_items.length === 1 ? "" : "s"}`}</p>
            </section>
            <nav className="sample-section-nav" aria-label="Case sections">
              <WorkbenchButton touchTarget onClick={() => document.getElementById("sample-review")?.focus()}>Review findings</WorkbenchButton>
              <WorkbenchButton touchTarget onClick={() => document.getElementById("sample-documents")?.focus()}>Read source documents</WorkbenchButton>
              <button ref={challengeToggle} type="button" aria-expanded={challengeOpen}
                onClick={() => setChallengeOpen(true)}>Try evidence challenge</button>
            </nav>
            {challengeOpen && <ChallengeSession sample={sample} caseId={caseId}
              onSource={(anchor, origin) => {
                citation.current = origin;
                setActiveQuote(anchor);
              }}
              onResetSource={() => { citation.current = null; setActiveQuote(null); }}
              onClose={() => {
                citation.current = null;
                setActiveQuote(null);
                setChallengeOpen(false);
                challengeToggle.current?.focus();
              }} />}
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 360px), 1fr))", gap: 16, minWidth: 0 }}>
              <WorkbenchPanel style={{ minWidth: 0 }}>
                <div id="sample-review" role="region" aria-label="Review findings" tabIndex={-1}>
                  <FactCards payerAuthorization={caseId === "case-001"} facts={sample.facts} onEvidenceClick={showEvidence} onCitationOrigin={rememberCitation}
                    sampleDescription="Structured facts from this synthetic sample." />
                  <GapAnalysisTable sample facts={sample.facts} findings={sample.findings} onEvidenceClick={showEvidence}
                    clinicalNotes={sample.documents.find(doc => doc.doc_id === "notes" && doc.type === "clinical_notes")}
                    notesByRequirement={caseId === "case-002" ? case002Notes : undefined}
                    onCitationOrigin={rememberCitation} timingUnverified={sample.case_id === "case-001"} />
                  {sample.case_id === "case-002" && <ReadOnlyRecommendation recommendation={sample.recommendation} />}
                </div>
              </WorkbenchPanel>
              <WorkbenchPanel style={{ minWidth: 0 }}>
                <div id="sample-documents" role="region" aria-label="Source documents" tabIndex={-1}>
                  <DocumentPanel sample payerAuthorizationLetter={caseId === "case-001"} documents={sample.documents} facilityId={sample.facility_id}
                    retrievedPolicySections={sample.retrieved_policy_sections} activeQuote={activeQuote}
                    onReturnToCitation={() => {
                      citation.current?.focus();
                      citation.current?.scrollIntoView?.({ block: "nearest" });
                    }} />
                </div>
              </WorkbenchPanel>
            </div>
          </>}
        </main>
        <footer>Educational demonstration using fictional data. No real patient information, approval action or persisted audit replay is performed here.</footer>
      </div>
    </WorkbenchScreen>
  );
}

function ChallengeSession({ sample, caseId, onSource, onClose, onResetSource }: {
  sample: PublicSample;
  caseId: SampleCaseId;
  onSource: (anchor: EvidenceRef, origin: HTMLButtonElement) => void;
  onClose: () => void;
  onResetSource: () => void;
}) {
  const generation = useRef<object | null>(null);
  const [retry, setRetry] = useState(0);
  const [state, setState] = useState<{
    sample: PublicSample; token: object; pending: boolean; verified: VerifiedChallenge | null;
  } | null>(null);
  useEffect(() => {
    const token = {};
    generation.current = token;
    setState({ sample, token, pending: true, verified: null });
    void verifyChallenge(sample, caseId).then(verified => {
      if (generation.current === token) setState({ sample, token, pending: false, verified });
    });
    return () => { if (generation.current === token) generation.current = null; };
  }, [sample, caseId, retry]);

  function current() {
    if (!state || state.sample !== sample || generation.current !== state.token) return null;
    return resolveChallenge(sample, state.verified);
  }
  function canRespond() {
    if (current()) return true;
    setState(value => value && { ...value, pending: false, verified: null });
    onResetSource();
    return false;
  }
  return <EvidenceChallenge challenge={current()}
    pending={!state || state.sample !== sample || state.pending}
    canRespond={canRespond}
    onInspect={origin => {
      // The UI supplies only its originating button, never a quote or document ID.
      const resolved = current();
      if (resolved && origin.isConnected) onSource(resolved.anchor, origin);
      else canRespond();
    }}
    onClose={() => { generation.current = null; onClose(); }}
    onRetry={() => {
      generation.current = null;
      setState(null);
      onResetSource();
      setRetry(value => value + 1);
    }} />;
}

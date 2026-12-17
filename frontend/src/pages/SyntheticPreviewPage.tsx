import { useEffect, useRef, useState } from "react";
import { ApiError, getPublicPreview, type PublicSample, type SampleCaseId } from "../api";
import type { EvidenceRef } from "../types";
import EvidenceChallenge from "../components/EvidenceChallenge";
import { resolveChallenge, verifyChallenge, type VerifiedChallenge } from "../evidence-challenges";
import DocumentPanel, { sampleDocumentHeading } from "../components/DocumentPanel";
import FactCards from "../components/FactCards";
import GapAnalysisTable from "../components/GapAnalysisTable";
import ReadOnlyRecommendation from "../components/ReadOnlyRecommendation";
import { claims, hasPayerApprovalLetter } from "../source-claims";
import { formatDocumentLabel, WorkbenchNotice, WorkbenchPanel, WorkbenchScreen } from "../ui/workbench";

const CHALLENGE_PANEL_ID = "evidence-challenge-panel";

const titles = {
  "case-001": "Case 001: Payer authorization (sample)",
  "case-002": "Case 002: Missing documentation (sample)",
  "case-003": "Case 003: Escalation (sample)",
};

const outcomes = {
  "case-001": ["Payer authorization received", "The payer authorized the visits. Human workbench approval is pending. The request says an April 8 physician order was attached. The packet contains an April 7 clinical note but no physician order. With no service date for the requested visits, the 30-day window cannot be checked."],
  "case-002": ["Supporting documentation reported missing", `${claims.queueCase002.text} Inspect the two requirements and the example next action below.`],
  "case-003": ["Escalated for compliance review", "No appeal draft was generated. The denial letter gives two reasons, medical necessity and incomplete documentation, and says conflicting reasons need compliance review before an appeal. This sample’s policy has a matching rule. The packet does not show that the two reasons contradict each other. " + claims.criterionCase003.text],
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
  // Who placed the current highlight. The challenge may clear only its own.
  const highlightOwner = useRef<"findings" | "challenge" | null>(null);
  const challengeToggle = useRef<HTMLButtonElement>(null);
  const [challengeOpen, setChallengeOpen] = useState(false);

  useEffect(() => { heading.current?.focus(); }, []);
  useEffect(() => {
    let current = true;
    setError(null);
    setSample(null);
    getPublicPreview(caseId).then((value) => {
      if (!current) return;
      if (caseId === "case-001" && !hasPayerApprovalLetter(value.documents)) {
        setError("The payer letter could not be verified for this sample.");
        return;
      }
      setSample(value);
    }).catch((reason: unknown) => {
      if (current) setError(reason instanceof ApiError && reason.status === 404
        ? "This sample is temporarily unavailable. Please retry."
        : "The sample could not be loaded. Please retry.");
    });
    return () => { current = false; };
  }, [caseId, attempt]);

  const showEvidence = (doc_id: string, quote: string) => {
    highlightOwner.current = "findings";
    setActiveQuote({ doc_id, quote });
  };
  const rememberCitation = (button: HTMLButtonElement) => { citation.current = button; };
  const clearChallengeHighlight = () => {
    if (highlightOwner.current !== "challenge") return;
    highlightOwner.current = null;
    citation.current = null;
    setActiveQuote(null);
  };
  const closeChallenge = () => {
    clearChallengeHighlight();
    setChallengeOpen(false);
    challengeToggle.current?.focus();
  };
  const sourceLabel = (docId: string) => {
    const doc = sample?.documents.find(candidate => candidate.doc_id === docId);
    return doc ? sampleDocumentHeading(doc, caseId === "case-001").title : formatDocumentLabel(docId);
  };
  const [outcome, detail] = outcomes[caseId];

  return (
    <WorkbenchScreen>
      <div className="public-preview">
        <a className="sample-skip" href="#preview-heading" onClick={event => {
          event.preventDefault();
          heading.current?.focus();
        }}>Skip to case preview</a>
        <main className="preview-main">
          <WorkbenchNotice>Synthetic example · Read-only · No live AI analysis</WorkbenchNotice>
          <div className="preview-header">
            <button type="button" onClick={onBack}>Back to case queue</button>
            <h1 id="preview-heading" ref={heading} tabIndex={-1}>{titles[caseId]}</h1>
          </div>
          {!sample && !error && <div role="status">Loading sample…</div>}
          {error && <div role="alert">
            <WorkbenchNotice tone="warning">{error}</WorkbenchNotice>
            <button type="button" onClick={() => {
              // Retry is removed while the sample reloads; focus returns to the page heading.
              heading.current?.focus();
              setAttempt(value => value + 1);
            }}>Retry</button>
          </div>}
          {sample && <>
            <div className="preview-summary">
            <section aria-labelledby="sample-outcome">
              <h2 id="sample-outcome">{outcome}</h2>
              <p>{detail}</p>
              {caseId === "case-003" && <p className="preview-stage"><strong>Stage not established.</strong> {claims.stageCase003.text}</p>}
              <p role="status" className="preview-meta">{sample.documents.length} synthetic documents{caseId !== "case-001" && ` · ${sample.findings.missing_items.length} missing item${sample.findings.missing_items.length === 1 ? "" : "s"}`}</p>
            </section>
            <nav className="sample-section-nav" aria-label="Case sections">
              <button type="button" onClick={() => document.getElementById("sample-review")?.focus()}>Review findings</button>
              <button type="button" onClick={() => document.getElementById("sample-documents")?.focus()}>Read source documents</button>
              <button ref={challengeToggle} type="button" aria-expanded={challengeOpen}
                aria-controls={challengeOpen ? CHALLENGE_PANEL_ID : undefined}
                onClick={() => challengeOpen ? closeChallenge() : setChallengeOpen(true)}>Try evidence challenge</button>
            </nav>
            </div>
            {challengeOpen && <ChallengeSession sample={sample} caseId={caseId}
              onSource={(anchor, origin) => {
                highlightOwner.current = "challenge";
                citation.current = origin;
                setActiveQuote(anchor);
              }}
              onResetSource={clearChallengeHighlight}
              onClose={closeChallenge} />}
            <div className="preview-columns">
              <WorkbenchPanel style={{ minWidth: 0 }}>
                <div id="sample-review" role="region" aria-label="Review findings" tabIndex={-1}>
                  <FactCards payerAuthorization={caseId === "case-001"} facts={sample.facts} onEvidenceClick={showEvidence} onCitationOrigin={rememberCitation}
                    sampleDescription="Structured facts from this synthetic sample."
                    sourceLabel={sourceLabel} sourceDocuments={sample.documents}
                    onBrowseSources={() => document.getElementById("sample-documents")?.focus()} />
                  <GapAnalysisTable sample facts={sample.facts} findings={sample.findings} onEvidenceClick={showEvidence}
                    clinicalNotes={sample.documents.find(doc => doc.doc_id === "notes" && doc.type === "clinical_notes")}
                    notesByRequirement={caseId === "case-002" ? case002Notes : undefined}
                    onCitationOrigin={rememberCitation} timingUnverified={sample.case_id === "case-001"} sourceLabel={sourceLabel} />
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
        <footer className="preview-footer">Educational demonstration using fictional data. No real patient information, approval action or persisted audit replay is performed here.</footer>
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
  return <EvidenceChallenge id={CHALLENGE_PANEL_ID} challenge={current()}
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

import { useCallback, useEffect, useState } from "react";
import type { CaseListItem } from "../types";
import { ApiError, getCases, isSampleCaseId, postRun, type SampleCaseId } from "../api";
import { claims } from "../source-claims";
import {
  palette,
  useMediaQuery,
  WorkbenchActionBar,
  WorkbenchButton,
  WorkbenchNotice,
  WorkbenchPageHeader,
  WorkbenchPanel,
  WorkbenchScreen,
  WorkbenchSectionHeading,
  WorkbenchStatusPill,
  workbenchStyles,
} from "../ui/workbench";

const pathTypeLabel: Record<string, { text: string; tone: "success" | "warning" | "danger" }> = {
  approval: { text: "Approval", tone: "success" },
  missing_documents: { text: "Missing Docs", tone: "warning" },
  escalation: { text: "Escalation", tone: "danger" },
};

interface Props {
  onSelectCase: (caseId: string, runId: string) => void;
  operatorMode?: boolean;
  onExploreSample?: (caseId: SampleCaseId) => void;
  restoreSampleFocus?: SampleCaseId;
  /** Public queue: the address named a case that is not one of the samples. */
  unknownSampleLink?: boolean;
}

function describeQueueError(error: unknown): string {
  if (error instanceof ApiError) {
    return error.detail ?? `Case queue unavailable (${error.status}). Retry the queue load.`;
  }
  return error instanceof Error ? error.message : String(error);
}

function describeRunStartError(error: unknown): string {
  if (error instanceof ApiError) {
    return error.detail ?? `Review could not start (${error.status}). Retry Run Review.`;
  }
  return error instanceof Error ? error.message : String(error);
}

export default function CaseListPage({ onSelectCase, operatorMode = false, onExploreSample, restoreSampleFocus, unknownSampleLink = false }: Props) {
  // Public queue only. Below 900px the six-column table cannot hold whole words
  // beside a 44px action, so cases are listed as cards instead.
  const mobile = useMediaQuery("(max-width: 899px)");
  const Container = operatorMode ? "div" : "main";
  const [cases, setCases] = useState<CaseListItem[]>([]);
  const [fetchingCases, setFetchingCases] = useState(true);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [runningCase, setRunningCase] = useState<string | null>(null);
  const [runError, setRunError] = useState<{ caseId: string; message: string } | null>(null);

  const loadCases = useCallback(() => {
    setFetchingCases(true);
    setFetchError(null);
    getCases()
      .then(setCases)
      .catch((e) => setFetchError(describeQueueError(e)))
      .finally(() => setFetchingCases(false));
  }, []);

  useEffect(() => {
    loadCases();
  }, [loadCases]);

  // Public queue: Retry is removed while the queue reloads, so keyboard focus
  // moves to the queue heading first instead of falling back to the page.
  function retryPublicQueue() {
    document.getElementById("case-queue")?.focus();
    loadCases();
  }

  useEffect(() => {
    if (restoreSampleFocus && !operatorMode && !fetchingCases) {
      document.getElementById(`explore-${restoreSampleFocus}`)?.focus();
    }
  }, [restoreSampleFocus, operatorMode, fetchingCases, cases]);

  async function handleRun(caseId: string) {
    if (!operatorMode) return;
    setRunningCase(caseId);
    setRunError(null);
    try {
      const run = await postRun(caseId);
      onSelectCase(caseId, run.run_id);
    } catch (e) {
      setRunError({ caseId, message: describeRunStartError(e) });
      setRunningCase(null);
    }
  }

  function exploreButton(id: string) {
    if (!isSampleCaseId(id)) return <span>Sample preview unavailable</span>;
    return <button type="button" className="sample-explore" id={`explore-${id}`} aria-label={`Explore sample for ${id}`}
      onClick={() => onExploreSample?.(id)}>Explore sample</button>;
  }

  function scenario(c: CaseListItem) {
    if (!operatorMode && c.case_id === "case-001") return "Payer authorization received";
    if (!operatorMode && c.case_id === "case-003") return "Two denial reasons";
    return c.scenario_title;
  }

  function pathPill(c: CaseListItem) {
    // Own entries only: a path type that happens to name an Object.prototype member is unknown.
    const pathInfo = Object.prototype.hasOwnProperty.call(pathTypeLabel, c.expected_path_type)
      ? pathTypeLabel[c.expected_path_type] : undefined;
    if (!pathInfo) return c.expected_path_type;
    const pending = !operatorMode && c.case_id === "case-001";
    return <WorkbenchStatusPill tone={pending ? "neutral" : pathInfo.tone}>{pending ? "Pending review" : pathInfo.text}</WorkbenchStatusPill>;
  }

  function summary(c: CaseListItem) {
    if (!operatorMode && c.case_id === "case-001") return "Compare the payer letter with the packet dates. Workbench review is still pending.";
    // The public card says which record states what; the recorded summary states the conflict as fact.
    if (!operatorMode && c.case_id === "case-002") return claims.queueCase002.text;
    if (!operatorMode && c.case_id === "case-003") return claims.queueCase003.text;
    return c.summary;
  }

  return (
    <WorkbenchScreen maxWidth={1320}>
      <Container className={operatorMode ? undefined : "public-preview"} style={{ display: "grid", gap: 16 }}>
        {!operatorMode && <a className="sample-skip" href="#case-queue" onClick={event => {
          event.preventDefault();
          document.getElementById("case-queue")?.focus();
        }}>Skip to case queue</a>}
        <WorkbenchPageHeader
          as={operatorMode ? "div" : "h1"}
          eyebrow={operatorMode ? "Clinical ops workbench" : "Synthetic, read-only sample"}
          title="Denial Review Workbench"
          description={operatorMode ? "Triage queue. Select a case to run denial review analysis." : "A workbench for checking insurance authorization decisions against their source documents. Explore three fictional cases: compare each outcome with the documents and follow a citation to its source."}
          actions={
            runningCase ? (
              <WorkbenchStatusPill tone="primary">Run in progress</WorkbenchStatusPill>
            ) : null
          }
        />

        {!operatorMode && <WorkbenchNotice>Synthetic example · Read-only · No live AI analysis</WorkbenchNotice>}
        {!operatorMode && unknownSampleLink && <div role="status">
          <WorkbenchNotice title="Sample not found" tone="warning">
            This link does not match one of the sample cases. Choose a case from the queue below.
          </WorkbenchNotice>
        </div>}

        <WorkbenchPanel>
          <div id="case-queue" tabIndex={-1}><WorkbenchSectionHeading
            title="Case Queue"
            description={
              fetchingCases
                ? "Loading cases…"
                : `${cases.length} case${cases.length !== 1 ? "s" : ""} ${operatorMode ? "available for review" : "listed"}.`
            }
          /></div>

          {fetchingCases ? (
            <WorkbenchNotice>Loading case queue…</WorkbenchNotice>
          ) : fetchError ? (
            <div role={operatorMode ? undefined : "alert"} style={{ display: "grid", gap: 12 }}>
              <WorkbenchNotice title="Case queue unavailable" tone="danger">
                The queue could not be loaded. Please retry.
                {operatorMode && <div style={{ marginTop: 6 }}>{fetchError}</div>}
              </WorkbenchNotice>
              <WorkbenchActionBar>
                {operatorMode ? <WorkbenchButton onClick={loadCases} size="sm" variant="primary">
                  Retry case queue
                </WorkbenchButton> : <button type="button" onClick={retryPublicQueue}>Retry case queue</button>}
              </WorkbenchActionBar>
            </div>
          ) : cases.length === 0 && !fetchError ? (
            operatorMode ? <WorkbenchNotice tone="neutral">
              No cases available. Verify the data directory contains case packets.
            </WorkbenchNotice> : <div role="status" style={{ display: "grid", gap: 12, justifyItems: "start" }}>
              <WorkbenchNotice tone="neutral">No cases available. Please try again later.</WorkbenchNotice>
              <button type="button" onClick={retryPublicQueue}>Retry case queue</button>
            </div>
          ) : !operatorMode && mobile ? (
            <ul className="sample-case-cards">
              {cases.map(c => <li key={c.case_id} aria-label={c.case_id}>
                <p className="sample-card-meta"><span>{c.case_id} · {c.facility_id}</span>
                  <span className="sample-card-path"><span>Path</span>{pathPill(c)}</span></p>
                <h3>{scenario(c)}</h3>
                <p className="sample-card-summary">{summary(c)}</p>
                {exploreButton(c.case_id)}
              </li>)}
            </ul>
          ) : (
            <div style={{ overflowX: "auto", WebkitOverflowScrolling: "touch" }}>
            <table className={operatorMode ? undefined : "sample-queue-table"} style={{ ...workbenchStyles.denseTable, minWidth: 700 }}>
              <thead>
                <tr style={workbenchStyles.denseTableHead}>
                  <th style={workbenchStyles.denseTableHeaderCell}>Case</th>
                  <th style={workbenchStyles.denseTableHeaderCell}>Facility</th>
                  <th style={workbenchStyles.denseTableHeaderCell}>Scenario</th>
                  <th style={workbenchStyles.denseTableHeaderCell}>Path</th>
                  <th style={workbenchStyles.denseTableHeaderCell}>Summary</th>
                  <th style={{ ...workbenchStyles.denseTableHeaderCell, textAlign: "right" }}>Action</th>
                </tr>
              </thead>
              <tbody>
                {cases.map((c) => {
                  const isRunning = runningCase === c.case_id;
                  const rowError = runError?.caseId === c.case_id ? runError.message : null;
                  return (
                    <tr key={c.case_id}>
                      <td style={{ ...workbenchStyles.denseTableCell, ...workbenchStyles.mono, whiteSpace: "nowrap" }}>
                        {c.case_id}
                      </td>
                      <td style={{ ...workbenchStyles.denseTableCell, ...workbenchStyles.mono, whiteSpace: "nowrap" }}>
                        {c.facility_id}
                      </td>
                      <td style={{ ...workbenchStyles.denseTableCell, fontWeight: 600 }}>
                        {scenario(c)}
                      </td>
                      <td style={{ ...workbenchStyles.denseTableCell, whiteSpace: "nowrap" }}>
                        {pathPill(c)}
                      </td>
                      <td style={{ ...workbenchStyles.denseTableCell, maxWidth: 320 }}>
                        <div style={{ display: "grid", gap: rowError ? 6 : 0 }}>
                          <span style={workbenchStyles.subdued}>{summary(c)}</span>
                          {rowError ? (
                            <span style={{ color: palette.danger, fontSize: 12 }}>{rowError}</span>
                          ) : null}
                        </div>
                      </td>
                      <td
                        style={{
                          ...workbenchStyles.denseTableCell,
                          textAlign: "right",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {operatorMode ? <WorkbenchButton
                          onClick={() => handleRun(c.case_id)}
                          disabled={isRunning}
                          size="sm"
                        >
                          {isRunning ? "Analyzing\u2026" : "Run Review"}
                        </WorkbenchButton> : exploreButton(c.case_id)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            </div>
          )}

          {runningCase ? (
            <div style={workbenchStyles.dividerTop}>
              <WorkbenchNotice tone="primary">
                Analyzing {runningCase}. Typically 10–20 seconds.
              </WorkbenchNotice>
            </div>
          ) : null}
        </WorkbenchPanel>
      </Container>
    </WorkbenchScreen>
  );
}

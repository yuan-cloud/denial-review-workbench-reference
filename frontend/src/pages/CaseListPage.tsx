import { useCallback, useEffect, useState } from "react";
import type { CaseListItem } from "../types";
import { ApiError, getCases, isSampleCaseId, postRun, type SampleCaseId } from "../api";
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

export default function CaseListPage({ onSelectCase, operatorMode = false, onExploreSample, restoreSampleFocus }: Props) {
  const mobile = useMediaQuery("(max-width: 760px)");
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
    return <WorkbenchButton touchTarget id={`explore-${id}`} aria-label={`Explore sample for ${id}`}
      onClick={() => onExploreSample?.(id)} size="sm">Explore sample</WorkbenchButton>;
  }

  function scenario(c: CaseListItem) {
    if (!operatorMode && c.case_id === "case-001") return "Payer authorization received";
    return c.scenario_title;
  }

  function summary(c: CaseListItem) {
    if (!operatorMode && c.case_id === "case-001") return "Compare the payer letter with the packet dates. Workbench review is still pending.";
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
          description={operatorMode ? "Triage queue. Select a case to run denial review analysis." : "Explore three fictional insurance reviews. Compare each outcome with the documents and follow a citation to its source."}
          actions={
            runningCase ? (
              <WorkbenchStatusPill tone="primary">Run in progress</WorkbenchStatusPill>
            ) : null
          }
        />

        {!operatorMode && <WorkbenchNotice>Synthetic example · Read-only · No live AI analysis</WorkbenchNotice>}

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
            <div style={{ display: "grid", gap: 12 }}>
              <WorkbenchNotice title="Case queue unavailable" tone="danger">
                The queue could not be loaded. Please retry.
                {operatorMode && <div style={{ marginTop: 6 }}>{fetchError}</div>}
              </WorkbenchNotice>
              <WorkbenchActionBar>
                <WorkbenchButton touchTarget={!operatorMode} onClick={loadCases} size="sm" variant="primary">
                  Retry case queue
                </WorkbenchButton>
              </WorkbenchActionBar>
            </div>
          ) : cases.length === 0 && !fetchError ? (
            <WorkbenchNotice tone="neutral">
              {operatorMode ? "No cases available. Verify the data directory contains case packets." : "No cases available. Please try again later."}
            </WorkbenchNotice>
          ) : !operatorMode && mobile ? (
            <ul className="sample-case-cards">
              {cases.map(c => <li key={c.case_id} aria-label={c.case_id}>
                <p>{c.case_id} · {c.facility_id}</p>
                <h3>{scenario(c)}</h3>
                <p>{summary(c)}</p>
                {exploreButton(c.case_id)}
              </li>)}
            </ul>
          ) : (
            <div style={{ overflowX: "auto", WebkitOverflowScrolling: "touch" }}>
            <table style={{ ...workbenchStyles.denseTable, minWidth: 700 }}>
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
                  const pathInfo = pathTypeLabel[c.expected_path_type];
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
                        {pathInfo ? (
                          <WorkbenchStatusPill tone={!operatorMode && c.case_id === "case-001" ? "neutral" : pathInfo.tone}>{!operatorMode && c.case_id === "case-001" ? "Pending review" : pathInfo.text}</WorkbenchStatusPill>
                        ) : (
                          c.expected_path_type
                        )}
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

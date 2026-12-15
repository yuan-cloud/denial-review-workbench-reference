import { useEffect, useState } from "react";
import type { Recommendation, CaseFindings } from "../types";
import { ApiError } from "../api";
import {
  palette,
  WorkbenchActionBar,
  WorkbenchButton,
  WorkbenchField,
  WorkbenchNotice,
  WorkbenchSectionHeading,
  WorkbenchStatusPill,
  workbenchStyles,
} from "../ui/workbench";

interface Props {
  recommendation: Recommendation | null;
  findings: CaseFindings | null;
  status: "approval_requested" | "approved" | "escalated";
  onApprove: (draftText: string) => Promise<void>;
  // Present when the server cannot confirm this run's approval (unresolved or inconsistent).
  recordedLabel?: string | null;
  approvalUnresolved?: { reason: string | null } | null;
  onRefresh?: () => void;
}

function describeApprovalError(error: unknown): string {
  if (error instanceof ApiError) {
    return error.detail ?? `Approval request failed (${error.status}). Reload the run and try again.`;
  }
  return error instanceof Error ? error.message : String(error);
}

export default function RecommendationEditor({
  recommendation,
  status,
  onApprove,
  approvalUnresolved = null,
  recordedLabel = null,
  onRefresh,
}: Props) {
  const [draftText, setDraftText] = useState(recommendation?.draft_text ?? "");
  const [approving, setApproving] = useState(false);
  const [approvalError, setApprovalError] = useState<string | null>(null);

  // Sync draft text when the upstream recommendation changes (e.g. after replay).
  useEffect(() => {
    if (recommendation?.draft_text) {
      setDraftText(recommendation.draft_text);
    }
    setApprovalError(null);
  }, [recommendation?.draft_text, status]);

  // Escalation — primary signal is the above-the-fold banner in RunPage;
  // here we just confirm the blocked state within the recommendation section.
  if (status === "escalated") {
    return (
      <div style={{ marginBottom: 20 }}>
        <WorkbenchSectionHeading
          title="Recommendation"
          description="No action available. Case is escalated."
        />
        <WorkbenchNotice tone="danger">
          Approval controls are disabled for escalated cases.
        </WorkbenchNotice>
      </div>
    );
  }

  if (!recommendation) {
    return (
      <div style={{ marginBottom: 20 }}>
        <WorkbenchSectionHeading
          title="Recommendation"
          description="No recommendation generated."
        />
        <WorkbenchNotice tone="neutral">
          Draft generation pending.
        </WorkbenchNotice>
      </div>
    );
  }

  async function handleApprove() {
    setApproving(true);
    setApprovalError(null);
    try {
      await onApprove(draftText);
    } catch (error) {
      setApprovalError(describeApprovalError(error));
    } finally {
      setApproving(false);
    }
  }

  const isApproved = status === "approved";
  const unresolved = approvalUnresolved !== null;

  return (
    <div style={{ marginBottom: 20 }}>
      <WorkbenchSectionHeading
        title="Recommendation"
        description={
          isApproved
            ? unresolved
              ? "Approval recorded but not confirmed."
              : recordedLabel ?? "Approved. Final recommendation locked."
            : "Review, edit, and finalize the drafted next action."
        }
      />

      <WorkbenchField label="Action Type" style={{ marginBottom: 12 }}>
        {recommendation.action_type}
      </WorkbenchField>

      <WorkbenchField label="Rationale" style={{ marginBottom: 12 }}>
        <div style={{ fontSize: 14, lineHeight: 1.5 }}>{recommendation.rationale}</div>
      </WorkbenchField>

      {isApproved ? (
        <WorkbenchField label="Final Text" tone={unresolved || recordedLabel ? "warning" : "success"} style={{ marginBottom: 12 }}>
          <div style={{ fontSize: 14, lineHeight: 1.5, whiteSpace: "pre-wrap" }}>
            {recommendation.draft_text}
          </div>
        </WorkbenchField>
      ) : (
        <div style={{ marginBottom: 12 }}>
          <div style={{ ...workbenchStyles.label, marginBottom: 6 }}>Draft Text</div>
          <textarea
            value={draftText}
            onChange={(e) => {
              setDraftText(e.target.value);
              setApprovalError(null);
            }}
            rows={4}
            disabled={unresolved}
            style={{
              width: "100%",
              padding: 10,
              border: "1px solid #d6dde6",
              borderRadius: 10,
              fontSize: 14,
              lineHeight: 1.5,
              resize: "vertical",
              fontFamily: "inherit",
              background: palette.surface,
              boxSizing: "border-box",
            }}
          />
        </div>
      )}

      {unresolved ? (
        <WorkbenchNotice title="Approval not confirmed" tone="danger">
          <div style={{ display: "grid", gap: 10 }}>
            <div>
              The server cannot confirm this approval. Do not approve again; an operator
              must resolve it. Approving again, or in another tab, cannot confirm it.
            </div>
            {approvalUnresolved?.reason ? <div>Reason: {approvalUnresolved.reason}</div> : null}
            {onRefresh ? (
              <WorkbenchActionBar>
                <WorkbenchButton onClick={onRefresh} size="sm" variant="secondary">
                  Reload run
                </WorkbenchButton>
              </WorkbenchActionBar>
            ) : null}
          </div>
        </WorkbenchNotice>
      ) : null}

      {approvalError && !isApproved && !unresolved ? (
        <WorkbenchNotice title="Approval did not complete" tone="danger">
          <div style={{ display: "grid", gap: 10 }}>
            <div>
              The drafted text is still in place. Reload the run if server state may
              have changed, or adjust the draft and approve again.
            </div>
            <div>{approvalError}</div>
            <WorkbenchActionBar>
              {onRefresh ? (
                <WorkbenchButton onClick={onRefresh} size="sm" variant="secondary">
                  Reload run
                </WorkbenchButton>
              ) : null}
              <WorkbenchButton
                onClick={() => setApprovalError(null)}
                size="sm"
                variant="ghost"
              >
                Dismiss
              </WorkbenchButton>
            </WorkbenchActionBar>
          </div>
        </WorkbenchNotice>
      ) : null}

      <WorkbenchActionBar>
        {isApproved && unresolved ? (
          <WorkbenchStatusPill tone="warning">Approval unconfirmed</WorkbenchStatusPill>
        ) : isApproved ? (
          <WorkbenchStatusPill tone={recordedLabel ? "warning" : "success"}>{recordedLabel ?? "Approved ✓"}</WorkbenchStatusPill>
        ) : (
          <WorkbenchButton
            onClick={handleApprove}
            disabled={approving || unresolved}
            variant="primary"
          >
            {approving ? "Approving…" : unresolved ? "Approval unconfirmed" : "Approve"}
          </WorkbenchButton>
        )}
      </WorkbenchActionBar>
    </div>
  );
}

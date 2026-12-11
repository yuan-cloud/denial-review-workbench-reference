import type { Recommendation } from "../types";
import { WorkbenchField, WorkbenchSectionHeading, workbenchStyles } from "../ui/workbench";

export default function ReadOnlyRecommendation({ recommendation }: { recommendation: Recommendation }) {
  return (
    <section aria-label="Example next action">
      <WorkbenchSectionHeading title="Example next action" description="Precomputed sample output for inspection." />
      <div style={{ ...workbenchStyles.stack, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
        <WorkbenchField label="Example action"><span className="sample-sentence">{recommendation.action_type.replace(/_/g, " ")}</span></WorkbenchField>
        <WorkbenchField label="Rationale">{recommendation.rationale}</WorkbenchField>
        <WorkbenchField label="Example draft">{recommendation.draft_text}</WorkbenchField>
      </div>
    </section>
  );
}

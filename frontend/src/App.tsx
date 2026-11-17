/// <reference types="vite/client" />
import { useState } from "react";
import CaseListPage from "./pages/CaseListPage";
import RunPage from "./pages/RunPage";
import SyntheticPreviewPage from "./pages/SyntheticPreviewPage";

type View =
  | { page: "cases"; restoreSampleFocus?: boolean }
  | { page: "preview" }
  | { page: "run"; caseId: string; runId: string };

export default function App() {
  const [view, setView] = useState<View>({ page: "cases" });
  const operatorMode = import.meta.env.VITE_OPERATOR_UI === "true";

  if (view.page === "preview") {
    return <SyntheticPreviewPage onBack={() => setView({ page: "cases", restoreSampleFocus: true })} />;
  }

  if (view.page !== "run" || !operatorMode) {
    return (
      <CaseListPage
        operatorMode={operatorMode}
        restoreSampleFocus={view.page === "cases" && view.restoreSampleFocus}
        onExploreSample={() => setView({ page: "preview" })}
        onSelectCase={(caseId: string, runId: string) => {
          if (operatorMode) setView({ page: "run", caseId, runId });
        }}
      />
    );
  }

  return (
    <RunPage
      caseId={view.caseId}
      runId={view.runId}
      onBack={() => setView({ page: "cases" })}
    />
  );
}

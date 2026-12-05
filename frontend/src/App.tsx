/// <reference types="vite/client" />
import { useEffect, useState } from "react";
import { isSampleCaseId, type SampleCaseId } from "./api";
import "./public-preview.css";
import CaseListPage from "./pages/CaseListPage";
import RunPage from "./pages/RunPage";
import SyntheticPreviewPage from "./pages/SyntheticPreviewPage";

type View =
  | { page: "cases"; restoreSampleFocus?: SampleCaseId }
  | { page: "preview"; caseId: SampleCaseId }
  | { page: "run"; caseId: string; runId: string };

function publicLocation(): View {
  const id = window.location.hash.slice(1);
  return isSampleCaseId(id) ? { page: "preview", caseId: id } : { page: "cases" };
}

export default function App() {
  const operatorMode = import.meta.env.VITE_OPERATOR_UI === "true";

  const [view, setView] = useState<View>(() => operatorMode ? { page: "cases" } : publicLocation());

  useEffect(() => {
    if (operatorMode) return;
    const synchronize = () => {
      const next = publicLocation();
      setView(current => {
        if (next.page === "cases") {
          return current.page === "preview" ? { ...next, restoreSampleFocus: current.caseId } : current;
        }
        return next;
      });
    };
    window.addEventListener("popstate", synchronize);
    window.addEventListener("hashchange", synchronize);
    return () => {
      window.removeEventListener("popstate", synchronize);
      window.removeEventListener("hashchange", synchronize);
    };
  }, [operatorMode]);

  function explore(caseId: SampleCaseId) {
    window.history.pushState({ fromSampleQueue: true }, "", `#${caseId}`);
    setView({ page: "preview", caseId });
  }

  if (view.page === "preview") {
    const backToQueue = () => {
      if (window.history.state?.fromSampleQueue === true) {
        window.history.back();
      } else {
        window.history.replaceState(null, "", window.location.pathname + window.location.search);
        setView({ page: "cases", restoreSampleFocus: view.caseId });
      }
    };
    return <SyntheticPreviewPage key={view.caseId} caseId={view.caseId} onBack={backToQueue} />;
  }

  if (view.page !== "run" || !operatorMode) {
    return (
      <CaseListPage
        operatorMode={operatorMode}
        restoreSampleFocus={view.page === "cases" ? view.restoreSampleFocus : undefined}
        onExploreSample={explore}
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

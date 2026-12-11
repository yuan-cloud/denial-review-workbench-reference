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

// A case-style fragment that names no sample, such as #case-004 or #case-002?run=true.
// The queue opens as before and says that the link matched nothing.
function unknownSampleFragment(): boolean {
  const id = window.location.hash.slice(1);
  return /^case-\d/i.test(id) && !isSampleCaseId(id);
}

export default function App() {
  const operatorMode = import.meta.env.VITE_OPERATOR_UI === "true";

  const [view, setView] = useState<View>(() => operatorMode ? { page: "cases" } : publicLocation());
  const [unknownLink, setUnknownLink] = useState(() => !operatorMode && unknownSampleFragment());

  useEffect(() => {
    if (operatorMode) return;
    const synchronize = () => {
      const next = publicLocation();
      setUnknownLink(unknownSampleFragment());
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
    setUnknownLink(false);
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
        unknownSampleLink={unknownLink}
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

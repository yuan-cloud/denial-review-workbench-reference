import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import App from "./App";
import sampleJson from "../../data/cases/case-002/saved_demo_run.json?raw";
import meta1 from "../../data/cases/case-001/meta.json?raw";
import meta2 from "../../data/cases/case-002/meta.json?raw";
import meta3 from "../../data/cases/case-003/meta.json?raw";

const sample = JSON.parse(sampleJson);
// The queue rows the backend builds from each packet's meta.json.
const meta = { "case-001": JSON.parse(meta1), "case-002": JSON.parse(meta2), "case-003": JSON.parse(meta3) };
const listed = (...ids: (keyof typeof meta)[]) => ids.map(id => meta[id]);
const NOT_FOUND = "This link does not match one of the sample cases. Choose a case from the queue below.";

// Mock fetch globally
const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

function okResponse(data: unknown) {
  return { ok: true, status: 200, json: () => Promise.resolve(data) };
}

beforeEach(() => {
  window.history.replaceState(null, "", "/");
  mockFetch.mockReset();
  vi.stubEnv("VITE_OPERATOR_UI", undefined);
});

afterEach(() => vi.unstubAllEnvs());

describe("App", () => {
  it.each([undefined, "", "false", "0", "TRUE", "1", " true", "true ", " true "])("defaults to public mode for flag %s", async (flag) => {
    vi.stubEnv("VITE_OPERATOR_UI", flag);
    mockFetch.mockResolvedValue(okResponse(listed("case-001", "case-002", "case-003")));
    render(<App />);
    expect(await screen.findAllByRole("button", { name: /^Explore sample for case-/ })).toHaveLength(3);
    expect(screen.queryByText("Sample not found")).not.toBeInTheDocument();
    expect(screen.queryByText("Sample preview unavailable")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Run Review" })).not.toBeInTheDocument();
    expect(mockFetch.mock.calls).toEqual([["http://localhost:8000/cases"]]);
  });

  it("opens the snapshot, follows citations and returns focus using only safe GETs", async () => {
    const cases = listed("case-001", "case-002", "case-003");
    mockFetch.mockResolvedValueOnce(okResponse(cases))
      .mockResolvedValueOnce(okResponse(sample)).mockResolvedValueOnce(okResponse(cases));
    const user = userEvent.setup();
    render(<App />);
    const explore = await screen.findByRole("button", { name: "Explore sample for case-002" });
    explore.focus();
    await user.keyboard("{Enter}");
    expect(window.location.hash).toBe("#case-002");
    expect(await screen.findByText(sample.recommendation.rationale)).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1 })).toHaveFocus();
    for (const ref of [...sample.facts.evidence_refs, ...sample.findings.evidence_refs]) {
      const citation = screen.getByRole("button", { name: new RegExp(ref.quote.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")) });
      citation.focus();
      await user.keyboard("{Enter}");
      expect(document.getElementById(`doc-${ref.doc_id}`)).toHaveFocus();
      expect(document.querySelector("mark")).toHaveTextContent(ref.quote);
    }
    expect(screen.queryByRole("button", { name: /approve|replay|run review/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Back to case queue" }));
    expect(await screen.findByRole("button", { name: "Explore sample for case-002" })).toHaveFocus();
    expect(mockFetch.mock.calls).toEqual([
      ["http://localhost:8000/cases"],
      ["http://localhost:8000/demo-fallback/case-002"],
      ["http://localhost:8000/cases"],
    ]);
  });

  it.each(["case-001", "case-003"] as const)("opens the %s fragment locally and restores its queue control", async id => {
    window.history.replaceState(null, "", `/#${id}`);
    mockFetch.mockResolvedValue(okResponse(listed(id)));
    render(<App />);
    expect(await screen.findByRole("button", { name: "Read source documents" })).toBeVisible();
    expect(mockFetch).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Back to case queue" }));
    expect(await screen.findByRole("button", { name: `Explore sample for ${id}` })).toHaveFocus();
    expect(window.location.hash).toBe("");
    expect(mockFetch.mock.calls).toEqual([["http://localhost:8000/cases"]]);
  });

  it.each(["#case-004", "#/runs/demo", "#case-002?run=true"])("opens the queue for unrecognized fragment %s", async hash => {
    window.history.replaceState(null, "", "/" + hash);
    mockFetch.mockResolvedValue(okResponse([]));
    render(<App />);
    expect(await screen.findByText(/No cases available/)).toBeVisible();
    expect(mockFetch.mock.calls).toEqual([["http://localhost:8000/cases"]]);
  });

  it.each([
    ["#case-004", true], ["#case-002?run=true", true], ["#CASE-002", true], ["#case-0020", true],
    ["", false], ["#/runs/demo", false], ["#case-queue", false], ["#preview-heading", false],
  ])("says a case link matched no sample for fragment %j: %s", async (hash, expected) => {
    window.history.replaceState(null, "", "/" + hash);
    mockFetch.mockResolvedValue(okResponse(listed("case-001", "case-002", "case-003")));
    render(<App />);
    expect(await screen.findAllByRole("button", { name: /^Explore sample for case-/ })).toHaveLength(3);
    if (expected) {
      const notice = screen.getByText("Sample not found").closest('[role="status"]');
      expect(notice).toHaveTextContent(NOT_FOUND);
    } else {
      expect(screen.queryByText("Sample not found")).not.toBeInTheDocument();
      expect(screen.queryByText(NOT_FOUND)).not.toBeInTheDocument();
    }
    // The address is left as the visitor wrote it.
    expect(window.location.hash).toBe(hash);
  });

  it("drops the unmatched-link notice once a sample is opened, and never shows it to operators", async () => {
    window.history.replaceState(null, "", "/#case-004");
    mockFetch.mockResolvedValue(okResponse(listed("case-001", "case-003")));
    const view = render(<App />);
    expect(await screen.findByText("Sample not found")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Explore sample for case-003" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Case 003: Escalation (sample)" })).toHaveFocus();
    expect(screen.queryByText("Sample not found")).not.toBeInTheDocument();
    view.unmount();

    window.history.replaceState(null, "", "/#case-004");
    vi.stubEnv("VITE_OPERATOR_UI", "true");
    render(<App />);
    expect(await screen.findAllByRole("button", { name: "Run Review" })).toHaveLength(2);
    expect(screen.queryByText("Sample not found")).not.toBeInTheDocument();
  });

  it("renders CaseListPage by default", async () => {
    mockFetch.mockResolvedValueOnce(
      okResponse(listed("case-001", "case-002"))
    );

    render(<App />);
    expect(screen.getByText("Denial Review Workbench")).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByText("case-001")).toBeInTheDocument();
    });
  });

  it("navigates to RunPage after Run Review click", async () => {
    vi.stubEnv("VITE_OPERATOR_UI", "true");
    // getCases response
    mockFetch.mockResolvedValueOnce(
      okResponse(listed("case-001"))
    );

    render(<App />);

    await waitFor(() => {
      expect(screen.getByText("case-001")).toBeInTheDocument();
    });

    // postRun response
    mockFetch.mockResolvedValueOnce(
      okResponse({
        run_id: "run-1",
        case_id: "case-001",
        facility_id: "fac-1",
        status: "approval_requested",
        documents: [],
        retrieved_policy_sections: [],
        facts: null,
        findings: null,
        recommendation: null,
        events: [],
        is_replay_response: false,
      })
    );

    // GET /runs/run-1 response (RunPage useEffect)
    mockFetch.mockResolvedValueOnce(
      okResponse({
        run_id: "run-1",
        case_id: "case-001",
        facility_id: "fac-1",
        status: "approval_requested",
        documents: [],
        retrieved_policy_sections: [],
        facts: null,
        findings: null,
        recommendation: null,
        events: [],
        is_replay_response: false,
      })
    );

    await userEvent.click(screen.getByText("Run Review"));

    await waitFor(() => {
      expect(screen.getByText(/Case: case-001/)).toBeInTheDocument();
      expect(screen.getByText(/Run: run-1/)).toBeInTheDocument();
    });
  });
});

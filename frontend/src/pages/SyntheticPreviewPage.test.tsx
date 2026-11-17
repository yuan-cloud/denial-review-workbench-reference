import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import sampleJson from "../../../data/cases/case-002/saved_demo_run.json?raw";
import SyntheticPreviewPage from "./SyntheticPreviewPage";

const sample = JSON.parse(sampleJson);
const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);
const ok = (data: unknown) => ({ ok: true, json: async () => data });

beforeEach(() => { mockFetch.mockReset(); });

describe("SyntheticPreviewPage", () => {
  it("announces loading and permits Back while the sample is pending", async () => {
    mockFetch.mockReturnValue(new Promise(() => {}));
    const onBack = vi.fn();
    render(<SyntheticPreviewPage onBack={onBack} />);
    expect(screen.getByRole("status")).toHaveTextContent("Loading sample");
    expect(screen.getByRole("heading", { level: 1 })).toHaveFocus();
    await userEvent.click(screen.getByRole("button", { name: "Back to case queue" }));
    expect(onBack).toHaveBeenCalledOnce();
  });

  it("shows the complete top-level snapshot with truthful labels and read-only recommendation", async () => {
    mockFetch.mockResolvedValueOnce(ok(sample));
    render(<SyntheticPreviewPage onBack={() => {}} />);
    expect(await screen.findByText(sample.recommendation.rationale)).toBeInTheDocument();
    expect(screen.getByText("Synthetic example · Read-only · No live AI analysis")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Case 002: Missing documentation (sample)");
    expect(screen.getByText("3 synthetic documents · 2 missing items")).toBeInTheDocument();
    for (const doc of sample.documents) expect(screen.getByText(doc.text)).toBeInTheDocument();
    for (const missing of sample.findings.missing_items) expect(screen.getByText(missing)).toBeInTheDocument();
    expect(screen.getAllByText("Missing", { exact: true })).toHaveLength(2);
    expect(screen.getByText("86%")).toBeInTheDocument();
    expect(screen.getByText("Confidence is a precomputed sample value, not measured accuracy.")).toBeInTheDocument();
    expect(screen.getByText("Structured facts from this synthetic sample.")).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Example next action" })).toHaveTextContent(sample.recommendation.draft_text);
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /approve|replay|run review/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/approval_requested|approval requested|live workspace|run history|first model pass/i)).not.toBeInTheDocument();
    expect(screen.getByRole("contentinfo")).toHaveTextContent("Educational demonstration using fictional data. No real patient information, approval action or persisted audit replay is performed here.");
    expect(document.body.textContent).not.toContain("—");
  });

  it("ignores conflicting event payloads", async () => {
    mockFetch.mockResolvedValueOnce(ok({ ...sample, events: [{ type: "draft_generated", payload: { recommendation: { rationale: "Event-only rationale" } } }] }));
    render(<SyntheticPreviewPage onBack={() => {}} />);
    expect(await screen.findByText(sample.recommendation.rationale)).toBeInTheDocument();
    expect(screen.queryByText("Event-only rationale")).not.toBeInTheDocument();
  });

  it("supports keyboard citation focus, scrolling and highlighting", async () => {
    const scroll = vi.fn();
    mockFetch.mockResolvedValueOnce(ok(sample));
    render(<SyntheticPreviewPage onBack={() => {}} />);
    const citation = await screen.findByRole("button", { name: /Authorization denied due to insufficient supporting documentation/ });
    const target = screen.getByRole("region", { name: "Denial Letter" });
    target.scrollIntoView = scroll;
    citation.focus();
    await userEvent.keyboard("{Enter}");
    expect(target).toHaveFocus();
    expect(scroll).toHaveBeenCalledWith({ block: "nearest" });
    expect(target.querySelector("mark")).toHaveTextContent(sample.facts.evidence_refs[0].quote);
    expect(screen.getByText("Quote located in sample source text").closest('[role="status"]')).toHaveAttribute("aria-live", "polite");
  });

  it.each(["404", "500", "invalid JSON", "malformed shape", "rejected fetch"])("offers safe Retry for %s without exposing repair instructions", async (failure) => {
    if (failure === "rejected fetch") mockFetch.mockRejectedValueOnce(new TypeError("offline"));
    else if (failure === "invalid JSON") mockFetch.mockResolvedValueOnce({ ok: true, json: async () => { throw new SyntaxError("invalid JSON"); } });
    else if (failure === "malformed shape") mockFetch.mockResolvedValueOnce(ok({ ...sample, facts: null }));
    else mockFetch.mockResolvedValueOnce({ ok: false, status: Number(failure), json: async () => ({ detail: "cp data/cases/source data/cases/target" }) });
    mockFetch.mockResolvedValueOnce(ok(sample));
    render(<SyntheticPreviewPage onBack={() => {}} />);
    expect(await screen.findByRole("alert")).toHaveTextContent(/Please retry/);
    expect(screen.queryByText(/cp data/)).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText(sample.recommendation.rationale)).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
    expect(mockFetch.mock.calls).toEqual([
      ["http://localhost:8000/demo-fallback/case-002"],
      ["http://localhost:8000/demo-fallback/case-002"],
    ]);
  });
});

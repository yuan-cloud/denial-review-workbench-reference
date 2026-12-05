// @ts-expect-error -- Node built-in in the Vitest runtime; no @types/node by design
import { webcrypto } from "node:crypto";
// @ts-expect-error -- Node built-in in the Vitest runtime; no @types/node by design
import { TextEncoder } from "node:util";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import sampleJson from "../../../data/cases/case-002/saved_demo_run.json?raw";
import payerFixture from "../case-001.preview.json?raw";
import escalationFixture from "../case-003.preview.json?raw";
import type { SavedSample } from "../api";
import type { EvidenceRef } from "../types";
import SyntheticPreviewPage from "./SyntheticPreviewPage";
import FactCards from "../components/FactCards";
import GapAnalysisTable from "../components/GapAnalysisTable";

const sample = JSON.parse(sampleJson);
const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);
const ok = (data: unknown) => ({ ok: true, json: async () => data });

const originalCrypto = globalThis.crypto;
const originalEncoder = globalThis.TextEncoder;
beforeEach(() => {
  mockFetch.mockReset();
  vi.stubGlobal("crypto", webcrypto);
  vi.stubGlobal("TextEncoder", TextEncoder);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.stubGlobal("crypto", originalCrypto);
  vi.stubGlobal("TextEncoder", originalEncoder);
});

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

  it("places each notes citation in its missing requirement row regardless of row order", async () => {
    const facts = { ...sample.facts, required_documents: [...sample.facts.required_documents].reverse() };
    mockFetch.mockResolvedValueOnce(ok({ ...sample, facts }));
    render(<SyntheticPreviewPage onBack={() => {}} />);
    for (const [requirement, quote] of [
      ["signed physician order within 30 days", "No signed physician order on file as of submission date."],
      ["progress notes within 30 days", "Progress notes last updated 02/10/2026, outside 30-day window."],
    ]) {
      const row = await screen.findByRole("row", { name: new RegExp(requirement) });
      expect(within(row).getByText("Missing", { exact: true })).toBeVisible();
      const button = within(row).getByRole("button", { name: `[Notes] “${quote}”` });
      button.focus();
      await userEvent.keyboard("{Enter}");
      const notes = screen.getByRole("region", { name: "Clinical Notes" });
      expect(notes).toHaveFocus();
      expect(notes.querySelector("mark")?.textContent).toBe(quote);
      await userEvent.tab();
      await userEvent.keyboard("{Enter}");
      expect(button).toHaveFocus();
    }
  });

  it("keeps a citation claimed by two rows once in Evidence and returns focus there", async () => {
    const req = "signed physician order within 30 days";
    const quote = "No signed physician order on file as of submission date.";
    const facts = { ...sample.facts, required_documents: [...sample.facts.required_documents, req] };
    mockFetch.mockResolvedValueOnce(ok({ ...sample, facts }));
    render(<SyntheticPreviewPage onBack={() => {}} />);
    const rows = await screen.findAllByRole("row", { name: new RegExp(req) });
    expect(rows).toHaveLength(2);
    for (const row of rows) expect(within(row).queryByRole("button")).not.toBeInTheDocument();
    const group = screen.getByRole("group", { name: "Gap analysis evidence" });
    const name = `[Notes] “${quote}”`;
    const button = within(group).getByRole("button", { name });
    expect(screen.getByRole("button", { name })).toBe(button);
    button.focus();
    await userEvent.keyboard("{Enter}");
    const notes = screen.getByRole("region", { name: "Clinical Notes" });
    expect(notes).toHaveFocus();
    expect(notes.querySelector("mark")?.textContent).toBe(quote);
    await userEvent.tab();
    expect(screen.getByRole("button", { name: "Return to citation" })).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    expect(button).toHaveFocus();
  });

  it.each(["absent text", "changed source date", "updated source and reference", "wrong source"])(
    "preserves the returned reference in Evidence for %s", async scenario => {
      const value: SavedSample = structuredClone(sample);
      const original = "Progress notes last updated 02/10/2026, outside 30-day window.";
      const updated = original.replace("02/10", "02/11");
      const notes = value.documents.find(doc => doc.doc_id === "notes")!;
      const ref = value.findings.evidence_refs.find(item => item.quote === original)!;
      if (scenario === "wrong source") ref.doc_id = "auth-request";
      else notes.text = notes.text.replace(original, scenario === "absent text" ? "" : updated);
      if (scenario === "updated source and reference") ref.quote = updated;
      mockFetch.mockResolvedValueOnce(ok(value));
      render(<SyntheticPreviewPage onBack={() => {}} />);
      const row = await screen.findByRole("row", { name: /progress notes within 30 days/i });
      expect(within(row).queryByRole("button")).not.toBeInTheDocument();
      expect(screen.getAllByText("Missing", { exact: true })).toHaveLength(2);
      const group = screen.getByRole("group", { name: "Gap analysis evidence" });
      const label = scenario === "wrong source" ? "Auth Request" : "Notes";
      const button = within(group).getByRole("button", { name: `[${label}] “${ref.quote}”` });
      button.focus();
      await userEvent.keyboard("{Enter}");
      const target = document.getElementById(`doc-${ref.doc_id}`)!;
      expect(target).toHaveFocus();
      if (scenario === "updated source and reference") {
        expect(target.querySelector("mark")?.textContent).toBe(updated);
      } else {
        expect(target.querySelector("mark")).toBeNull();
        expect(screen.getByText("Quote not found in sample source; inspect manually")).toBeVisible();
      }
    }
  );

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
    await userEvent.tab();
    expect(screen.getByRole("button", { name: "Return to citation" })).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    expect(citation).toHaveFocus();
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

describe("local case outcomes", () => {
  it("separates payer authorization, human review and the missing service date", async () => {
    render(<SyntheticPreviewPage caseId="case-001" onBack={() => {}} />);
    expect(await screen.findByRole("heading", { name: "Payer authorization received" })).toBeVisible();
    expect(screen.getByText(/Human workbench approval is pending/)).toHaveTextContent(/no service date/);
    const letter = screen.getByRole("region", { name: "Payer authorization letter" });
    expect(letter).toHaveAttribute("id", "doc-denial-letter");
    expect(within(letter).getByRole("heading", { name: "Payer authorization letter" })).toBeVisible();
    expect(letter).toHaveTextContent("The payer approved the requested visits.");
    expect(letter).toHaveTextContent("Authorization approved. All required documentation received and verified.");
    expect(screen.getAllByText("Timing not established")).toHaveLength(2);
    expect(screen.queryByText("Present")).not.toBeInTheDocument();
    expect(screen.queryByText(/Proceed with/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Example next action" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /approve|run review|replay/i })).not.toBeInTheDocument();
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("shows the escalation conflict and missing assessment without a draft or action", async () => {
    render(<SyntheticPreviewPage caseId="case-003" onBack={() => {}} />);
    expect(await screen.findByRole("heading", { name: "Escalated for compliance review" })).toBeVisible();
    expect(screen.getByRole("region", { name: "Denial Letter" })).toBeVisible();
    expect(screen.getByText("denial cites both medical necessity and incomplete documentation")).toBeVisible();
    expect(screen.getByRole("row", { name: /functional assessment within 60 days Missing/i })).toBeVisible();
    expect(screen.queryByRole("region", { name: "Example next action" })).not.toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /approve|run review|replay/i })).not.toBeInTheDocument();
    expect(mockFetch).not.toHaveBeenCalled();
  });

  for (const [id, fixture] of [["case-001", payerFixture], ["case-003", escalationFixture]] as const) {
    it(`returns to the initiating control for every ${id} citation`, async () => {
      const { facts, findings } = JSON.parse(fixture);
      const refs: EvidenceRef[] = [...facts.evidence_refs, ...findings.evidence_refs];
      render(<SyntheticPreviewPage caseId={id} onBack={() => {}} />);
      const controls = await screen.findAllByRole("button", { name: /“/ });
      expect(controls).toHaveLength(refs.length);
      for (const [i, button] of controls.entries()) {
        const { doc_id, quote } = refs[i];
        expect(button).toHaveAccessibleName(expect.stringContaining(quote));
        button.focus();
        await userEvent.keyboard("{Enter}");
        const source = document.getElementById(`doc-${doc_id}`);
        expect(source).toHaveFocus();
        expect(source?.querySelector("mark")?.textContent).toBe(quote);
        await userEvent.tab();
        expect(screen.getByRole("button", { name: "Return to citation" })).toHaveFocus();
        await userEvent.keyboard("{Enter}");
        expect(button).toHaveFocus();
      }
      expect(mockFetch).not.toHaveBeenCalled();
    });
  }
});


describe("verified challenge journey", () => {
  const oracle = [
    { id: "case-001", source: "Authorization Request", quote: "Physician order dated 04/08/2026 attached.", answer: "Not established", reason: "requested service date is absent" },
    { id: "case-002", source: "Clinical Notes", quote: "Progress notes last updated 02/10/2026, outside 30-day window.", answer: "Contradicted", reason: "outside the 30-day window" },
    { id: "case-003", source: "Denial Letter", quote: "Conflicting denial reasons require compliance review before appeal.", answer: "Supported", reason: "no generated appeal draft" },
  ] as const;
  async function open() {
    await userEvent.click(await screen.findByRole("button", { name: "Try evidence challenge" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Supported" })).toBeEnabled());
    return screen.getByRole("region", { name: "Evidence challenge" });
  }

  for (const row of oracle) {
    it.each(["Supported", "Contradicted", "Not established"])(row.id + " grades the actual loaded sample: %s", async choice => {
      mockFetch.mockResolvedValue(ok(sample));
      render(<SyntheticPreviewPage caseId={row.id} onBack={() => {}} />);
      const region = await open();
      const control = within(region).getByRole("button", { name: choice });
      control.focus();
      await userEvent.keyboard("{Enter}");
      expect(control).toHaveFocus();
      expect(within(region).getAllByRole("status")[0]).toHaveTextContent((choice === row.answer ? "Correct." : "Reconsider.") + " " + row.answer + ".");
      expect(within(region).getAllByRole("status")[0]).toHaveTextContent(row.reason);
      expect(mockFetch).toHaveBeenCalledTimes(row.id === "case-002" ? 1 : 0);
    });

    it(row.id + " inspects the authentic source and returns to each initiating control", async () => {
      mockFetch.mockResolvedValue(ok(sample));
      render(<SyntheticPreviewPage caseId={row.id} onBack={() => {}} />);
      const region = await open();
      const origins = [within(region).getByRole("button", { name: "Inspect authentic source" })];
      if (row.id === "case-002") origins.push(within(region).getByRole("button", { name: "Inspect original wording" }));
      for (const origin of origins) {
        origin.focus();
        await userEvent.keyboard("{Enter}");
        const source = screen.getByRole("region", { name: row.source });
        expect(source).toHaveFocus();
        expect(source.querySelector("mark")?.textContent).toBe(row.quote);
        await userEvent.tab();
        expect(screen.getByRole("button", { name: "Return to citation" })).toHaveFocus();
        await userEvent.keyboard("{Enter}");
        expect(origin).toHaveFocus();
      }
      await userEvent.click(within(region).getByRole("button", { name: row.answer }));
      await userEvent.click(within(region).getByRole("button", { name: "Close challenge" }));
      expect(screen.getByRole("button", { name: "Try evidence challenge" })).toHaveFocus();
      expect(document.querySelector("mark")).toBeNull();
      const reopened = await open();
      for (const status of within(reopened).getAllByRole("status")) expect(status).toBeEmptyDOMElement();
    });
  }

  it.each(["answer", "source"])("refuses changed case002 context at the trusted %s interaction", async action => {
    const value = structuredClone(sample);
    mockFetch.mockResolvedValue(ok(value));
    render(<SyntheticPreviewPage onBack={() => {}} />);
    const region = await open();
    value.documents[0].text += " Additional context.";
    await userEvent.click(within(region).getByRole("button", { name: action === "answer" ? "Supported" : "Inspect authentic source" }));
    expect(within(region).getByRole("status")).toHaveTextContent("Challenge unavailable");
    expect(within(region).getByRole("button", { name: "Supported" })).toBeDisabled();
    expect(document.querySelector("mark")).toBeNull();
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it("withholds grading for an invalid loaded source while the rest of the preview remains usable", async () => {
    const value = structuredClone(sample);
    value.retrieved_policy_sections.push("Additional policy.");
    mockFetch.mockResolvedValue(ok(value));
    render(<SyntheticPreviewPage onBack={() => {}} />);
    await userEvent.click(await screen.findByRole("button", { name: "Try evidence challenge" }));
    expect(await screen.findByText(/Challenge unavailable/)).toBeVisible();
    expect(screen.getByRole("button", { name: "Inspect authentic source" })).toBeDisabled();
    expect(screen.getByRole("region", { name: "Example next action" })).toBeVisible();
  });

  function deferredDigests() {
    const finish: ((value: ArrayBuffer) => void)[] = [];
    vi.spyOn(webcrypto.subtle, "digest").mockImplementation(() => new Promise(resolve => { finish.push(resolve); }));
    return finish;
  }
  function hexBytes(hex: string) {
    return Uint8Array.from({ length: hex.length / 2 }, (_, index) => Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16));
  }
  const payerDigest = () => hexBytes("6eb1c17d896a255772fa55d15f351a59c49cfca84a4e7d86334fccc990acc696").buffer;

  it("ignores A to B to A results, including the old A completing after return", async () => {
    const finish = deferredDigests();
    const view = render(<SyntheticPreviewPage caseId="case-001" onBack={() => {}} />);
    await userEvent.click(await screen.findByRole("button", { name: "Try evidence challenge" }));
    view.rerender(<SyntheticPreviewPage caseId="case-003" onBack={() => {}} />);
    await userEvent.click(await screen.findByRole("button", { name: "Try evidence challenge" }));
    view.rerender(<SyntheticPreviewPage caseId="case-001" onBack={() => {}} />);
    await userEvent.click(await screen.findByRole("button", { name: "Try evidence challenge" }));
    await act(async () => { finish[0](payerDigest()); finish[1](payerDigest()); });
    expect(screen.getByRole("button", { name: "Supported" })).toBeDisabled();
    await act(async () => { finish[2](payerDigest()); });
    expect(screen.getByRole("button", { name: "Supported" })).toBeEnabled();
    expect(screen.getByRole("region", { name: "Evidence challenge" })).not.toHaveTextContent("Correct.");
  });

  it("invalidates close/reopen and retry attempts and never restores old feedback", async () => {
    const finish = deferredDigests();
    render(<SyntheticPreviewPage caseId="case-001" onBack={() => {}} />);
    await userEvent.click(await screen.findByRole("button", { name: "Try evidence challenge" }));
    await userEvent.click(screen.getByRole("button", { name: "Close challenge" }));
    await act(async () => { finish[0](payerDigest()); });
    expect(screen.queryByRole("region", { name: "Evidence challenge" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Try evidence challenge" }));
    await act(async () => { finish[1](new ArrayBuffer(32)); });
    await userEvent.click(screen.getByRole("button", { name: "Retry verification" }));
    expect(screen.getByRole("button", { name: "Supported" })).toBeDisabled();
    await act(async () => { finish[2](payerDigest()); });
    expect(screen.getByRole("button", { name: "Supported" })).toBeEnabled();
    expect(screen.getByRole("region", { name: "Evidence challenge" })).not.toHaveTextContent("Correct.");
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("clears an answered case when navigating away and back", async () => {
    const view = render(<SyntheticPreviewPage caseId="case-001" onBack={() => {}} />);
    await open();
    await userEvent.click(screen.getByRole("button", { name: "Not established" }));
    view.rerender(<SyntheticPreviewPage caseId="case-003" onBack={() => {}} />);
    await screen.findByRole("button", { name: "Try evidence challenge" });
    view.rerender(<SyntheticPreviewPage caseId="case-001" onBack={() => {}} />);
    const region = await open();
    expect(within(region).getByRole("status")).toBeEmptyDOMElement();
  });

  it("keeps public evidence readable and grouped without fabricating a progress-notes citation", async () => {
    render(<SyntheticPreviewPage caseId="case-001" onBack={() => {}} />);
    const row = await screen.findByRole("row", { name: /progress notes within 30 days/ });
    expect(within(row).getByText("No citation recorded for this progress-notes requirement.")).toBeVisible();
    expect(within(row).queryByRole("button")).not.toBeInTheDocument();
    expect(screen.getByText("Payer authorized; human review pending")).toBeVisible();
    expect(screen.getByRole("group", { name: "Extracted facts evidence" }).querySelector(".sample-citation")).not.toBeNull();
    expect(screen.getByRole("group", { name: "Gap analysis evidence" }).querySelector(".sample-citation")).not.toBeNull();
    expect(screen.getByText("95%")).toBeVisible();
    expect(document.body.textContent).not.toContain("—");
  });

  it("preserves default operator evidence styling, labels and callbacks", async () => {
    const value = JSON.parse(payerFixture);
    const onEvidence = vi.fn();
    render(<><FactCards facts={value.facts} onEvidenceClick={onEvidence} />
      <GapAnalysisTable facts={value.facts} findings={value.findings} onEvidenceClick={onEvidence} /></>);
    expect(screen.getByText("None — authorization approved")).toBeVisible();
    expect(screen.getByText("High")).toBeVisible();
    expect(screen.getAllByText("Present")).toHaveLength(2);
    expect(document.querySelector(".sample-citation")).toBeNull();
    const citation = screen.getByRole("button", { name: /Physician order dated/ });
    expect(citation).toHaveStyle({ fontSize: "12px", background: "none" });
    await userEvent.click(citation);
    expect(onEvidence).toHaveBeenCalledWith("auth-request", "Physician order dated 04/08/2026 attached.");
  });
});

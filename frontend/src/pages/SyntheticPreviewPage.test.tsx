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
import * as api from "../api";
import type { SavedSample } from "../api";
import type { EvidenceRef } from "../types";
import SyntheticPreviewPage from "./SyntheticPreviewPage";
import FactCards from "../components/FactCards";
import GapAnalysisTable from "../components/GapAnalysisTable";
import { AUTHORIZATION_QUOTE, CONFIDENCE_NOT_SHOWN, CONFLICT_SCOPE, MISSING_MEANS, REPORTED_ATTACHMENT_NOTE, claims, reportedAttachmentLines } from "../source-claims";

const sample = JSON.parse(sampleJson);
// Titles of the document regions, as the reviewer reads them on the page.
const regionTitle: Record<string, string> = {
  "denial-letter": "Denial Letter", "auth-request": "Authorization Request", notes: "Clinical Notes",
};
// Case 001 also shows one citation the preview itself derives from the payer letter. It comes first on the page.
const withDerived = (id: string, refs: EvidenceRef[]): EvidenceRef[] =>
  id === "case-001" ? [{ doc_id: "denial-letter", quote: AUTHORIZATION_QUOTE }, ...refs] : refs;
const paragraphs = (status: HTMLElement) => Array.from(status.querySelectorAll("p"), p => p.textContent);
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
    expect(screen.getByRole("heading", { name: "Policy excerpts saved with this sample" })).toBeVisible();
    expect(screen.queryByText(/Retrieved policy text from/)).not.toBeInTheDocument();
    expect(Array.from(document.querySelectorAll(".sample-policy-text section"), section => section.lastChild?.textContent)).toEqual(sample.retrieved_policy_sections);
    for (const doc of sample.documents) expect(screen.getByText(doc.text)).toBeInTheDocument();
    for (const missing of sample.findings.missing_items) expect(screen.getByText(missing)).toBeInTheDocument();
    expect(screen.getAllByText("Missing", { exact: true })).toHaveLength(2);
    expect(screen.getByText("Confidence not shown")).toBeInTheDocument();
    expect(screen.getByText(CONFIDENCE_NOT_SHOWN)).toBeInTheDocument();
    expect(screen.queryByText("86%")).not.toBeInTheDocument();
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
      // The citation has a full-width row of its own in the requirement's row group,
      // after the requirement and its status, and it names that requirement.
      const rowGroup = row.closest("tbody")!;
      const [first, second, ...rest] = within(rowGroup).getAllByRole("row");
      expect(first).toBe(row);
      expect(rest).toHaveLength(0);
      const button = within(second).getByRole("button", { name: `Clinical Notes “${quote}”` });
      expect(within(rowGroup).getAllByRole("button")).toEqual([button]);
      expect(within(second).getAllByRole("cell")).toHaveLength(1);
      expect(button.closest("td")).toHaveAttribute("colspan", "2");
      expect(button).toHaveAccessibleDescription(requirement);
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
    for (const row of rows) {
      expect(within(row.closest("tbody")!).getAllByRole("row")).toEqual([row]);
      expect(within(row.closest("tbody")!).queryByRole("button")).not.toBeInTheDocument();
    }
    const group = screen.getByRole("group", { name: "Citation recorded for the gap analysis" });
    expect(group).toHaveTextContent("Recorded for the analysis as a group, not matched to a single requirement.");
    const name = `Clinical Notes “${quote}”`;
    const button = within(group).getByRole("button", { name });
    expect(screen.getByRole("button", { name })).toBe(button);
    expect(button).not.toHaveAttribute("aria-describedby");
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
      expect(within(row.closest("tbody")!).getAllByRole("row")).toEqual([row]);
      expect(within(row.closest("tbody")!).queryByRole("button")).not.toBeInTheDocument();
      expect(screen.getAllByText("Missing", { exact: true })).toHaveLength(2);
      const group = screen.getByRole("group", { name: "Citation recorded for the gap analysis" });
      const label = scenario === "wrong source" ? "Authorization Request" : "Clinical Notes";
      const button = within(group).getByRole("button", { name: `${label} “${ref.quote}”` });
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
    // The Retry control is gone; focus rests on the page heading, not the page body.
    expect(screen.getByRole("heading", { level: 1 })).toHaveFocus();
    expect(mockFetch.mock.calls).toEqual([
      ["http://localhost:8000/demo-fallback/case-002"],
      ["http://localhost:8000/demo-fallback/case-002"],
    ]);
  });
});

describe("local case outcomes", () => {
  it("withholds authorization when only another document contains the payer quotation", async () => {
    const value = structuredClone(await api.getPublicPreview("case-001"));
    const letter = value.documents.find(doc => doc.doc_id === "denial-letter")!;
    const notes = value.documents.find(doc => doc.doc_id === "notes")!;
    expect(letter.text).toContain(AUTHORIZATION_QUOTE);
    letter.text = letter.text.replace(AUTHORIZATION_QUOTE, "");
    notes.text += " " + AUTHORIZATION_QUOTE;
    vi.spyOn(api, "getPublicPreview").mockResolvedValueOnce(value);
    render(<SyntheticPreviewPage caseId="case-001" onBack={() => {}} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("The payer letter could not be verified");
    expect(screen.queryByText("Payer authorization received")).not.toBeInTheDocument();
    expect(screen.queryByText("The payer approved the requested visits.")).not.toBeInTheDocument();
    expect(screen.queryByText("Authorization status")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Payer authorization letter.*Authorization approved/i })).not.toBeInTheDocument();
    expect(screen.queryByText("Payer authorized; human review pending")).not.toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Source for the authorization status" })).not.toBeInTheDocument();
  });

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
    // No action control. A citation button may quote the payer's own word, "Authorization approved."
    const group = screen.getByRole("group", { name: "Source for the authorization status" });
    const citation = within(group).getByRole("button", { name: "Payer authorization letter “Authorization approved.”" });
    expect(citation).toHaveClass("sample-citation");
    expect(screen.queryAllByRole("button", { name: /approve|run review|replay/i })).toEqual([citation]);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("shows the recorded finding and missing assessment without a draft or action", async () => {
    render(<SyntheticPreviewPage caseId="case-003" onBack={() => {}} />);
    expect(await screen.findByRole("heading", { name: "Escalated for compliance review" })).toBeVisible();
    expect(screen.getByRole("region", { name: "Denial Letter" })).toBeVisible();
    expect(screen.getByText("denial cites both medical necessity and incomplete documentation")).toBeVisible();
    expect(screen.getByText("Recorded finding")).toBeVisible();
    expect(screen.queryByText(/^Recorded (conflicts?|findings)$/i)).not.toBeInTheDocument();
    expect(screen.queryByText("Conflicts")).not.toBeInTheDocument();
    expect(screen.getByRole("row", { name: /functional assessment within 60 days Missing/i })).toBeVisible();
    // The summary says which record states what. The records do state it:
    const documents: { doc_id: string; text: string }[] = JSON.parse(escalationFixture).documents;
    const textOf = (id: string) => documents.find(doc => doc.doc_id === id)!.text;
    expect(textOf("denial-letter")).toContain("two stated reasons: service not medically necessary, and documentation incomplete.");
    expect(textOf("denial-letter")).toContain("Conflicting denial reasons require compliance review before appeal.");
    expect(textOf("notes")).toContain("Assessment overdue as of submission date.");
    const summary = screen.getByRole("region", { name: "Escalated for compliance review" });
    expect(summary).toHaveTextContent("No appeal draft was generated.");
    expect(summary).toHaveTextContent("The denial letter gives two reasons, medical necessity and incomplete documentation, and says conflicting reasons need compliance review before an appeal.");
    expect(summary).toHaveTextContent("This sample’s policy has a matching rule.");
    expect(summary).toHaveTextContent(claims.criterionCase003.text);
    expect(summary).toHaveTextContent("The packet does not show that the two reasons contradict each other.");
    expect(summary).toHaveTextContent("Stage not established. " + claims.stageCase003.text);
    const scope = screen.getByText(CONFLICT_SCOPE);
    expect(scope).toBeVisible();
    expect(scope).toHaveTextContent("The letter lists two reasons and directs conflicting cases to compliance review.");
    expect(scope).toHaveTextContent("The saved findings flag this case for escalation.");
    // It does not restate a record's claim as the page's own finding.
    expect(summary).not.toHaveTextContent(/The payer cites both|\. The required functional assessment is overdue|the required functional assessment|reasons (?:are|is) (?:incompatible|contradictory)/);
    expect(screen.queryByRole("region", { name: "Example next action" })).not.toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /approve|run review|replay/i })).not.toBeInTheDocument();
    expect(mockFetch).not.toHaveBeenCalled();
  });

  for (const [id, fixture] of [["case-001", payerFixture], ["case-003", escalationFixture]] as const) {
    it(`returns to the initiating control for every ${id} citation`, async () => {
      const { facts, findings } = JSON.parse(fixture);
      const refs = withDerived(id, [...facts.evidence_refs, ...findings.evidence_refs]);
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

  // What is recorded for these two cases is one list of references per analysis step.
  // The page shows each list as such, complete and in order, and ties none of it to a card or a row.
  it.each([
    ["case-001", payerFixture, "Citation recorded for the extracted facts", "Citation recorded for the gap analysis"],
    ["case-003", escalationFixture, "Citation recorded for the extracted facts", "Citations recorded for the gap analysis"],
  ] as const)("%s: recorded references are shown as group-level, complete and with nothing added", async (id, fixture, factsName, gapName) => {
    const { facts, findings } = JSON.parse(fixture) as { facts: { evidence_refs: EvidenceRef[] }; findings: { evidence_refs: EvidenceRef[] } };
    render(<SyntheticPreviewPage caseId={id} onBack={() => {}} />);
    const factsGroup = await screen.findByRole("group", { name: factsName });
    const gapGroup = screen.getByRole("group", { name: gapName });
    expect(factsGroup).toHaveTextContent("Recorded for the facts as a group, not as support for each one. To check a fact, read the source documents.");
    expect(gapGroup).toHaveTextContent("Recorded for the analysis as a group, not matched to a single requirement.");
    const quoted = (group: HTMLElement) => within(group).getAllByRole("button", { name: /“/ });
    const quotes = (group: HTMLElement) => quoted(group).map(button => button.querySelector(".sample-citation-quote")!.textContent);
    expect(quotes(factsGroup)).toEqual(facts.evidence_refs.map(ref => `“${ref.quote}”`));
    expect(quotes(gapGroup)).toEqual(findings.evidence_refs.map(ref => `“${ref.quote}”`));
    // Case 001 adds one citation the preview derives from the payer letter, in its own group, apart from the recorded ones.
    const derived = screen.queryByRole("group", { name: "Source for the authorization status" });
    if (id === "case-001") {
      expect(derived).toHaveTextContent("The citation is not one of the recorded citations below.");
      expect(within(derived!).getAllByRole("button")).toHaveLength(1);
      expect(within(derived!).getByRole("button")).toHaveAccessibleName(`Payer authorization letter “${AUTHORIZATION_QUOTE}”`);
    } else expect(derived).toBeNull();
    expect(screen.getAllByRole("button", { name: /“/ })).toHaveLength(facts.evidence_refs.length + findings.evidence_refs.length + (derived ? 1 : 0));
    for (const button of screen.getAllByRole("button", { name: /“/ })) {
      expect(button).not.toHaveAttribute("aria-describedby");
      expect(button.closest("td")).toBeNull();
    }
    // No requirement row carries a citation, and no heading claims support for individual values.
    for (const body of Array.from(document.querySelectorAll("tbody"))) expect(within(body).queryByRole("button")).not.toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/Evidence for (?:extracted facts|gap analysis)/);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it.each(["case-001", "case-002", "case-003"] as const)("%s: the facts lead straight to the source documents without citing anything", async id => {
    mockFetch.mockResolvedValue(ok(sample));
    render(<SyntheticPreviewPage caseId={id} onBack={() => {}} />);
    const jump = await screen.findByRole("button", { name: "Go to source documents" });
    expect(screen.getByRole("group", { name: /recorded for the extracted facts$/ })).toContainElement(jump);
    jump.focus();
    await userEvent.keyboard("{Enter}");
    const documents = screen.getByRole("region", { name: "Source documents" });
    expect(documents).toHaveFocus();
    expect(within(documents).getAllByRole("heading", { level: 3 })).toHaveLength(3);
    expect(document.querySelector("mark")).toBeNull();
    expect(screen.queryByText(/^Evidence focus/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Return to citation" })).not.toBeInTheDocument();
  });

  const MISSING = MISSING_MEANS;
  const TIMING = "Timing not established means the document is recorded as present, but the packet gives no service date to check the window against.";
  it.each([
    ["case-001", payerFixture, [TIMING]],
    ["case-002", sampleJson, [MISSING]],
    ["case-003", escalationFixture, [MISSING]],
  ] as const)("%s: explains the statuses its gap table shows, changes none and invents no date", async (id, fixture, expected) => {
    const { facts, findings } = JSON.parse(fixture) as { facts: { required_documents: string[] }; findings: { missing_items: string[] } };
    mockFetch.mockResolvedValue(ok(sample));
    render(<SyntheticPreviewPage caseId={id} onBack={() => {}} />);
    const table = await screen.findByRole("table");
    const legend = document.getElementById(table.getAttribute("aria-describedby")!)!;
    expect(paragraphs(legend)).toEqual([...expected]);
    expect(legend.textContent).not.toMatch(/\d/);
    // Recorded states are shown exactly as recorded.
    expect(screen.queryAllByText("Missing", { exact: true })).toHaveLength(findings.missing_items.length);
    const present = facts.required_documents.length - findings.missing_items.length;
    expect(screen.queryAllByText("Timing not established")).toHaveLength(id === "case-001" ? present : 0);
    expect(screen.queryAllByText("Present")).toHaveLength(id === "case-001" ? 0 : present);
    // Requirement names keep their recorded text; only their display is sentence-cased.
    for (const requirement of facts.required_documents) expect(screen.getByText(requirement)).toHaveClass("sample-sentence");
  });
});


describe("source attribution on the public preview", () => {
  const documentsOf = (fixture: string): { doc_id: string; text: string }[] => JSON.parse(fixture).documents;

  it("case-001: every reported attachment is labelled where it is cited and where it is read, and nothing else is", async () => {
    render(<SyntheticPreviewPage caseId="case-001" onBack={() => {}} />);
    await screen.findByRole("heading", { name: "Payer authorization received" });
    const expected = documentsOf(payerFixture).flatMap(doc => reportedAttachmentLines(doc.text));
    expect(expected).toHaveLength(3);
    // Citations: the two recorded ones that quote an attachment carry the note; the payer-letter one does not.
    const noted = Array.from(document.querySelectorAll(".sample-citation-note"));
    expect(noted.map(n => n.textContent)).toEqual([REPORTED_ATTACHMENT_NOTE, REPORTED_ATTACHMENT_NOTE]);
    for (const note of noted) expect(note.previousElementSibling).toHaveClass("sample-citation");
    // The note is outside every citation's accessible name, so each name keeps one format.
    for (const button of screen.getAllByRole("button", { name: /“/ })) expect(button).not.toHaveAccessibleName(/not inspected/);
    // Documents: the note follows exactly the documents that contain a reported line, and quotes it.
    const notes = Array.from(document.querySelectorAll(".sample-reported-note"));
    expect(notes).toHaveLength(2);
    for (const note of notes) expect(note).toHaveTextContent("No attachment is part of this packet, so none was inspected.");
    expect(notes.map(note => note.closest("section")?.id)).toEqual(["doc-auth-request", "doc-notes"]);
    expect(within(document.getElementById("doc-denial-letter")!).queryByText(/reports an attachment/)).toBeNull();
  });

  it.each(["case-002", "case-003"] as const)("%s: no attachment note appears, because no source line reports one", async id => {
    mockFetch.mockResolvedValue(ok(sample));
    render(<SyntheticPreviewPage caseId={id} onBack={() => {}} />);
    await screen.findByRole("region", { name: "Source documents" });
    expect(document.querySelector(".sample-citation-note, .sample-reported-note")).toBeNull();
  });

  it("case-001: the April 7 clinical note is present, but the physician order and requested service date are absent", async () => {
    render(<SyntheticPreviewPage caseId="case-001" onBack={() => {}} />);
    const summary = await screen.findByRole("region", { name: "Payer authorization received" });
    expect(document.getElementById("doc-notes")).toHaveTextContent("Patient seen 04/07/2026.");
    expect(summary).toHaveTextContent("The request says an April 8 physician order was attached.");
    expect(summary).toHaveTextContent("The packet contains an April 7 clinical note but no physician order.");
    expect(summary).toHaveTextContent("With no service date for the requested visits, the 30-day window cannot be checked.");
    expect(summary).not.toHaveTextContent(/contains none of them/i);
    expect(summary.textContent).not.toMatch(/\d{2}\/\d{2}\/\d{4}/);
    expect(summary.textContent).not.toMatch(/verified|all required documentation (?:is )?present/i);
  });

  it("case-003: the stage notice is shown on that case only and carries the attributed sentence", async () => {
    render(<SyntheticPreviewPage caseId="case-003" onBack={() => {}} />);
    await screen.findByRole("heading", { name: "Escalated for compliance review" });
    expect(document.querySelectorAll(".preview-stage")).toHaveLength(1);
    expect(document.querySelector(".preview-stage")).toHaveTextContent("Stage not established. " + claims.stageCase003.text);
  });

  it.each(["case-001", "case-002"] as const)("%s: no stage notice and no conflict-scope sentence", async id => {
    mockFetch.mockResolvedValue(ok(sample));
    render(<SyntheticPreviewPage caseId={id} onBack={() => {}} />);
    await screen.findByRole("region", { name: "Source documents" });
    expect(document.querySelector(".preview-stage")).toBeNull();
    expect(screen.queryByText(CONFLICT_SCOPE)).toBeNull();
    expect(screen.queryByText(/^(Recorded (findings?|conflicts?)|Conflicts)$/i)).not.toBeInTheDocument();
  });

  it("case-002: the missing and stale items are attributed to the notes, not to the denial letter", async () => {
    mockFetch.mockResolvedValue(ok(sample));
    render(<SyntheticPreviewPage caseId="case-002" onBack={() => {}} />);
    const summary = await screen.findByRole("region", { name: "Supporting documentation reported missing" });
    expect(summary).toHaveTextContent(claims.queueCase002.text);
    expect(screen.getByRole("table")).toHaveAccessibleDescription(MISSING_MEANS);
  });

  it.each(["case-001", "case-002", "case-003"] as const)("%s: shows no confidence percentage anywhere in the sample view", async id => {
    mockFetch.mockResolvedValue(ok(sample));
    render(<SyntheticPreviewPage caseId={id} onBack={() => {}} />);
    await screen.findByRole("region", { name: "Source documents" });
    expect(screen.getByText("Confidence not shown")).toBeVisible();
    expect(screen.getByText(CONFIDENCE_NOT_SHOWN)).toBeVisible();
    expect(document.body.textContent).not.toMatch(/\b\d{2,3}\s?%/);
  });

  it("the operator view keeps its own wording: no sample notes, no stage notice, and the confidence percentage", () => {
    const value = JSON.parse(payerFixture);
    render(<FactCards facts={value.facts} onEvidenceClick={() => {}} />);
    expect(screen.getByText("95%")).toBeInTheDocument();
    expect(document.querySelector(".sample-confidence, .sample-citation-note")).toBeNull();
    expect(screen.queryByText("Confidence not shown")).toBeNull();
  });
});

describe("verified challenge journey", () => {
  const oracle = [
    { id: "case-001", source: "Authorization Request", quote: "Physician order dated 04/08/2026 attached.", answer: "Not established", reason: "requested service date is absent" },
    { id: "case-002", source: "Clinical Notes", quote: "Progress notes last updated 02/10/2026, outside 30-day window.", answer: "Contradicted", reason: "outside the 30-day window" },
    { id: "case-003", source: "Denial Letter", quote: "Conflicting denial reasons require compliance review before appeal.", answer: "Supported", reason: "no generated appeal draft" },
  ] as const;
  async function open() {
    await userEvent.click(await screen.findByRole("button", { name: "Try evidence challenge" }));
    await waitFor(() => expect(screen.getByRole("radio", { name: "Supported" })).toBeEnabled());
    return screen.getByRole("region", { name: "Evidence challenge" });
  }

  for (const row of oracle) {
    it.each(["Supported", "Contradicted", "Not established"])(row.id + " grades the actual loaded sample: %s", async choice => {
      mockFetch.mockResolvedValue(ok(sample));
      render(<SyntheticPreviewPage caseId={row.id} onBack={() => {}} />);
      const region = await open();
      const control = within(region).getByRole("radio", { name: choice });
      control.focus();
      await userEvent.keyboard(" ");
      expect(control).toHaveFocus();
      expect(control).toBeChecked();
      const status = within(region).getAllByRole("status")[0];
      if (choice === row.answer) {
        expect(paragraphs(status)[0]).toBe(`Your answer: ${choice}. This matches the recorded judgment.`);
      } else {
        expect(paragraphs(status)[0]).toBe(`Your answer: ${choice}. This differs from the recorded judgment.`);
        expect(status).not.toHaveTextContent(row.answer);
        expect(status).not.toHaveTextContent(row.reason);
        await userEvent.click(within(region).getByRole("button", { name: "Show recorded judgment" }));
        expect(paragraphs(status)[0]).toBe(`Your answer: ${choice}. The recorded judgment is ${row.answer}.`);
      }
      expect(status).toHaveTextContent(row.reason);
      expect(paragraphs(status).slice(-1)).toEqual(["You can change your answer."]);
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
      await userEvent.click(within(region).getByRole("radio", { name: row.answer }));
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
    await userEvent.click(action === "answer" ? within(region).getByRole("radio", { name: "Supported" })
      : within(region).getByRole("button", { name: "Inspect authentic source" }));
    expect(within(region).getByRole("status")).toHaveTextContent("Challenge unavailable");
    expect(within(region).getByRole("radio", { name: "Supported" })).toBeDisabled();
    expect(within(region).getByRole("radio", { name: "Supported" })).not.toBeChecked();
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
    expect(screen.getByRole("radio", { name: "Supported" })).toBeDisabled();
    await act(async () => { finish[2](payerDigest()); });
    expect(screen.getByRole("radio", { name: "Supported" })).toBeEnabled();
    expect(screen.getByRole("region", { name: "Evidence challenge" })).not.toHaveTextContent(/Your answer|recorded judgment is|Correct\./);
    expect(screen.queryAllByRole("radio", { checked: true })).toHaveLength(0);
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
    expect(screen.getByRole("heading", { name: "Evidence challenge" })).toHaveFocus();
    expect(screen.getByRole("radio", { name: "Supported" })).toBeDisabled();
    await act(async () => { finish[2](payerDigest()); });
    expect(screen.getByRole("radio", { name: "Supported" })).toBeEnabled();
    expect(screen.getByRole("region", { name: "Evidence challenge" })).not.toHaveTextContent(/Your answer|recorded judgment is|Correct\./);
    expect(screen.queryAllByRole("radio", { checked: true })).toHaveLength(0);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("clears an answered case when navigating away and back", async () => {
    const view = render(<SyntheticPreviewPage caseId="case-001" onBack={() => {}} />);
    await open();
    await userEvent.click(screen.getByRole("radio", { name: "Not established" }));
    expect(screen.getAllByRole("status").some(status => status.textContent?.includes("Your answer: Not established."))).toBe(true);
    view.rerender(<SyntheticPreviewPage caseId="case-003" onBack={() => {}} />);
    await screen.findByRole("button", { name: "Try evidence challenge" });
    view.rerender(<SyntheticPreviewPage caseId="case-001" onBack={() => {}} />);
    const region = await open();
    expect(within(region).getByRole("status")).toBeEmptyDOMElement();
    expect(within(region).queryAllByRole("radio", { checked: true })).toHaveLength(0);
  });

  it("keeps public evidence readable and grouped without fabricating a progress-notes citation", async () => {
    render(<SyntheticPreviewPage caseId="case-001" onBack={() => {}} />);
    const row = await screen.findByRole("row", { name: /progress notes within 30 days/ });
    const rowGroup = row.closest("tbody")!;
    expect(within(rowGroup).getAllByRole("row")).toHaveLength(2);
    expect(within(rowGroup).getByText("No citation recorded for this progress-notes requirement.")).toBeVisible();
    expect(within(rowGroup).queryByRole("button")).not.toBeInTheDocument();
    // The order requirement has neither a citation nor a note: nothing is recorded against it either.
    const order = screen.getByRole("row", { name: /signed physician order within 30 days/ });
    expect(within(order.closest("tbody")!).getAllByRole("row")).toEqual([order]);
    expect(screen.getByText("Payer authorized; human review pending")).toBeVisible();
    expect(screen.getByRole("group", { name: "Citation recorded for the extracted facts" }).querySelector(".sample-citation")).not.toBeNull();
    expect(screen.getByRole("group", { name: "Citation recorded for the gap analysis" }).querySelector(".sample-citation")).not.toBeNull();
    expect(screen.getByText("Confidence not shown")).toBeVisible();
    expect(screen.queryByText("95%")).not.toBeInTheDocument();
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
    // None of the public-preview arrangement reaches the operator components.
    expect(document.querySelector(".sample-evidence-scope, .sample-gap-legend, .sample-sentence, .sample-no-citation, [colspan]")).toBeNull();
    expect(document.querySelectorAll("tbody")).toHaveLength(1);
    expect(screen.getByRole("table")).not.toHaveAttribute("aria-describedby");
    expect(screen.queryByRole("group")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Go to source documents" })).not.toBeInTheDocument();
    expect(screen.getAllByText("Evidence")).toHaveLength(2);
    expect(document.body.textContent).not.toMatch(/recorded for|Missing means|Timing not established/);
    const citation = screen.getByRole("button", { name: /Physician order dated/ });
    expect(citation).toHaveStyle({ fontSize: "12px", background: "none" });
    await userEvent.click(citation);
    expect(onEvidence).toHaveBeenCalledWith("auth-request", "Physician order dated 04/08/2026 attached.");
  });
});

describe("highlight ownership and disclosure", () => {
  const cases = [
    { id: "case-001", fixture: payerFixture, source: "Authorization Request" },
    { id: "case-002", fixture: sampleJson, source: "Clinical Notes" },
    { id: "case-003", fixture: escalationFixture, source: "Denial Letter" },
  ] as const;
  async function openChallenge() {
    const toggle = await screen.findByRole("button", { name: "Try evidence challenge" });
    await userEvent.click(toggle);
    await waitFor(() => expect(screen.getByRole("radio", { name: "Supported" })).toBeEnabled());
    return toggle;
  }
  const marks = () => Array.from(document.querySelectorAll("mark"), mark => mark.textContent);

  for (const { id, fixture } of cases) {
    it(`${id}: a findings highlight survives opening and closing the challenge, by either control`, async () => {
      mockFetch.mockResolvedValue(ok(sample));
      const refs = withDerived(id, [...JSON.parse(fixture).facts.evidence_refs, ...JSON.parse(fixture).findings.evidence_refs]);
      render(<SyntheticPreviewPage caseId={id} onBack={() => {}} />);
      const citation = (await screen.findAllByRole("button", { name: /“/ }))[0];
      await userEvent.click(citation);
      const before = marks();
      expect(before).toEqual([refs[0].quote]);
      // Relation: citation, then open and close, leaves the page as the citation alone left it.
      for (const closeWith of ["Close challenge", "Try evidence challenge"]) {
        const toggle = await openChallenge();
        expect(marks()).toEqual(before);
        await userEvent.click(screen.getByRole("button", { name: closeWith }));
        expect(screen.queryByRole("region", { name: "Evidence challenge" })).not.toBeInTheDocument();
        expect(toggle).toHaveFocus();
        expect(marks()).toEqual(before);
      }
      await userEvent.click(screen.getByRole("button", { name: "Return to citation" }));
      expect(citation).toHaveFocus();
    });

    it(`${id}: the challenge clears the highlight it placed, and only while it still owns it`, async () => {
      mockFetch.mockResolvedValue(ok(sample));
      render(<SyntheticPreviewPage caseId={id} onBack={() => {}} />);
      const citation = (await screen.findAllByRole("button", { name: /“/ })).slice(-1)[0];
      await userEvent.click(citation);
      await openChallenge();
      // The challenge takes over a findings highlight, so closing clears it.
      await userEvent.click(screen.getByRole("button", { name: "Inspect authentic source" }));
      expect(marks()).toHaveLength(1);
      await userEvent.click(screen.getByRole("button", { name: "Close challenge" }));
      expect(marks()).toEqual([]);
      expect(screen.queryByRole("button", { name: "Return to citation" })).not.toBeInTheDocument();
      // A findings citation chosen after the challenge's inspection owns the highlight again.
      await openChallenge();
      await userEvent.click(screen.getByRole("button", { name: "Inspect authentic source" }));
      await userEvent.click(citation);
      const owned = marks();
      await userEvent.click(screen.getByRole("button", { name: "Close challenge" }));
      expect(marks()).toEqual(owned);
      await userEvent.click(screen.getByRole("button", { name: "Return to citation" }));
      expect(citation).toHaveFocus();
    });
  }

  it("discloses the challenge with one toggle that names its panel only while the panel exists", async () => {
    render(<SyntheticPreviewPage caseId="case-003" onBack={() => {}} />);
    const toggle = await screen.findByRole("button", { name: "Try evidence challenge" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(toggle).not.toHaveAttribute("aria-controls");
    toggle.focus();
    await userEvent.keyboard("{Enter}");
    const region = await screen.findByRole("region", { name: "Evidence challenge" });
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(toggle).toHaveAttribute("aria-controls", region.id);
    expect(region.id).not.toBe("");
    expect(toggle).toHaveFocus();
    await waitFor(() => expect(screen.getByRole("radio", { name: "Supported" })).toBeEnabled());
    await userEvent.click(screen.getByRole("radio", { name: "Contradicted" }));
    await userEvent.click(screen.getByRole("button", { name: "Inspect authentic source" }));
    expect(marks()).toHaveLength(1);
    toggle.focus();
    await userEvent.keyboard("{Enter}");
    expect(screen.queryByRole("region", { name: "Evidence challenge" })).not.toBeInTheDocument();
    expect(toggle).toHaveAccessibleName("Try evidence challenge");
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(toggle).not.toHaveAttribute("aria-controls");
    expect(toggle).toHaveFocus();
    expect(marks()).toEqual([]);
    // Toggling twice returns to a fresh exercise, as Close and reopen does.
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(screen.getByRole("radio", { name: "Supported" })).toBeEnabled());
    expect(screen.queryAllByRole("radio", { checked: true })).toHaveLength(0);
    for (const status of within(screen.getByRole("region", { name: "Evidence challenge" })).getAllByRole("status")) expect(status).toBeEmptyDOMElement();
  });

  for (const { id, fixture, source } of cases) {
    it(`${id}: every citation is named for the document region it opens, in one format`, async () => {
      mockFetch.mockResolvedValue(ok(sample));
      const value = JSON.parse(fixture);
      const refs = withDerived(id, [...value.facts.evidence_refs, ...value.findings.evidence_refs]);
      render(<SyntheticPreviewPage caseId={id} onBack={() => {}} />);
      const controls = await screen.findAllByRole("button", { name: /“/ });
      expect(controls).toHaveLength(refs.length);
      for (const [index, control] of controls.entries()) {
        const expected = id === "case-001" && refs[index].doc_id === "denial-letter" ? "Payer authorization letter" : regionTitle[refs[index].doc_id];
        const label = control.querySelector(".sample-source-label")!.textContent!;
        expect(label).toBe(expected);
        expect(control).toHaveAccessibleName(`${expected} “${refs[index].quote}”`);
        expect(control.textContent).not.toMatch(/[[\]]|:\s*“|^\s*:/);
        await userEvent.click(control);
        const region = document.activeElement as HTMLElement;
        expect(region.id).toBe(`doc-${refs[index].doc_id}`);
        expect(region).toHaveAccessibleName(label);
      }
      // The challenge names its recorded source the same way.
      await openChallenge();
      expect(screen.getByRole("heading", { name: `Recorded source: ${source}` })).toBeVisible();
      await userEvent.click(screen.getByRole("button", { name: "Inspect authentic source" }));
      expect(document.activeElement).toHaveAccessibleName(source);
    });

    it(`${id}: names a payer only when the packet names it`, async () => {
      mockFetch.mockResolvedValue(ok(sample));
      const value = JSON.parse(fixture);
      render(<SyntheticPreviewPage caseId={id} onBack={() => {}} />);
      const payer = (await screen.findByText("Payer", { exact: true })).parentElement!.querySelector("div")!.textContent!;
      const stated = value.documents.some((doc: { text: string }) => doc.text.includes(value.facts.payer));
      expect(stated).toBe(id === "case-002");
      expect(payer).toBe(stated ? value.facts.payer : "Not stated in these documents");
      if (!stated) expect(document.body.textContent).not.toContain(value.facts.payer);
    });
  }

  it("shows the evidence quote in the notice as readable text in typographic quotes", async () => {
    mockFetch.mockResolvedValueOnce(ok(sample));
    render(<SyntheticPreviewPage onBack={() => {}} />);
    const citation = await screen.findByRole("button", { name: /Authorization denied due to insufficient supporting documentation/ });
    for (const doc of sample.documents) expect(screen.getByText(doc.text)).toHaveClass("sample-source-text");
    await userEvent.click(citation);
    const quote = screen.getByText(/^Evidence quote:/);
    expect(quote.textContent).toBe("Evidence quote: “Authorization denied due to insufficient supporting documentation.”");
    expect(quote).toHaveClass("sample-notice-quote");
    expect(quote).not.toHaveAttribute("style");
    // A status message in the tone of the page's other notice, not the blue used for links.
    const focus = screen.getByText("Evidence focus: Denial Letter").parentElement!;
    const neutral = screen.getByText("Synthetic example · Read-only · No live AI analysis").parentElement!;
    expect(neutral.style.color).toContain("--drw-neutral-text");
    expect(focus.style.color).toBe(neutral.style.color);
    expect(focus.style.background).toBe(neutral.style.background);
    for (const text of document.querySelectorAll(".sample-source-text, .sample-policy-text")) {
      expect((text as HTMLElement).style.fontSize).toBe("");
    }
    expect(document.querySelectorAll(".sample-policy-text")).toHaveLength(sample.retrieved_policy_sections.length);
  });

  it.each(["case-001", "case-002", "case-003"] as const)("%s: public controls carry no inline styling, so one stylesheet decides their size", async id => {
    mockFetch.mockResolvedValue(ok(sample));
    render(<SyntheticPreviewPage caseId={id} onBack={() => {}} />);
    await openChallenge();
    await userEvent.click(screen.getByRole("radio", { name: "Supported" }));
    await userEvent.click(screen.getByRole("button", { name: "Inspect authentic source" }));
    const styled = Array.from(document.querySelectorAll(".public-preview button, .public-preview label, .public-preview h1"))
      .filter(element => element.hasAttribute("style"));
    expect(styled).toEqual([]);
    expect(document.querySelector(".public-preview [aria-pressed]")).toBeNull();
  });
});

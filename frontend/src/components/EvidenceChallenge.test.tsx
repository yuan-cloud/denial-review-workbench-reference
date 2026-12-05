import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { ResolvedChallenge, Judgment } from "../evidence-challenges";
import EvidenceChallenge from "./EvidenceChallenge";

const choices = ["Supported", "Contradicted", "Not established"] as const;
const oracle = [
  ["case-001", "Not established", "Physician order dated 04/08/2026 attached."],
  ["case-002", "Contradicted", "Progress notes last updated 02/10/2026, outside 30-day window."],
  ["case-003", "Supported", "Conflicting denial reasons require compliance review before appeal."],
] as const;
function props(index = 0) {
  const [caseId, answer, quote] = oracle[index];
  const challenge: ResolvedChallenge = {
    anchor: { doc_id: "test-source", quote },
    exercise: { caseId, answer, quote, claim: "Test claim", explanation: "Test explanation",
      policy: "Test policy", source: "Test source", group: "facts", docId: "test-source", docType: "auth_request", digest: "test" },
  };
  return { challenge, pending: false, canRespond: vi.fn(() => true), onInspect: vi.fn(), onClose: vi.fn(), onRetry: vi.fn() };
}

describe("EvidenceChallenge controls", () => {
  for (const [index, [id, expected]] of oracle.entries()) {
    it.each(choices)(id + " answers %s with accessible, revisable feedback", async (answer: Judgment) => {
      const callbacks = props(index);
      render(<EvidenceChallenge {...callbacks} />);
      const button = screen.getByRole("button", { name: answer });
      button.focus();
      await userEvent.keyboard("{Enter}");
      expect(button).toHaveFocus();
      expect(button).toHaveAttribute("aria-pressed", "true");
      const feedback = screen.getAllByRole("status")[0];
      expect(feedback).toHaveAttribute("aria-live", "polite");
      expect(feedback).toHaveAttribute("aria-atomic", "true");
      expect(feedback).toHaveTextContent((answer === expected ? "Correct." : "Reconsider.") + " " + expected + ".");
      expect(callbacks.onInspect).not.toHaveBeenCalled();
      const revision = choices.find(choice => choice !== answer)!;
      await userEvent.click(screen.getByRole("button", { name: revision }));
      expect(button).toHaveAttribute("aria-pressed", "false");
      expect(screen.getByRole("button", { name: revision })).toHaveAttribute("aria-pressed", "true");
    });
  }

  it.each(["Matches", "Does not match"])("keeps authenticity choice %s ungraded and out of citations", async label => {
    const callbacks = props(1);
    render(<EvidenceChallenge {...callbacks} />);
    const region = screen.getByRole("region", { name: "Altered quotation: ungraded" });
    await userEvent.click(within(region).getByRole("button", { name: label }));
    expect(within(region).getByRole("status")).toHaveTextContent("Ungraded: the authentic source says “outside”");
    expect(within(region).getByRole("status")).not.toHaveTextContent(/Correct|Reconsider/);
    expect(callbacks.onInspect).not.toHaveBeenCalled();
    const original = within(region).getByRole("button", { name: "Inspect original wording" });
    await userEvent.click(original);
    expect(callbacks.onInspect.mock.calls).toEqual([[original]]);
  });

  it("disables grading and citation while pending or unavailable, and resets feedback", async () => {
    const callbacks = props();
    const view = render(<EvidenceChallenge {...callbacks} />);
    await userEvent.click(screen.getByRole("button", { name: "Supported" }));
    view.rerender(<EvidenceChallenge {...callbacks} challenge={null} pending />);
    for (const label of [...choices, "Inspect authentic source"]) expect(screen.getByRole("button", { name: label })).toBeDisabled();
    expect(screen.queryByText(/Reconsider/)).not.toBeInTheDocument();
    view.rerender(<EvidenceChallenge {...callbacks} challenge={null} />);
    expect(screen.getByRole("status")).toHaveTextContent("Challenge unavailable");
    await userEvent.click(screen.getByRole("button", { name: "Retry verification" }));
    expect(callbacks.onRetry).toHaveBeenCalledOnce();
    view.rerender(<EvidenceChallenge {...callbacks} />);
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
  });

  it("rechecks before accepting an answer and sends only the originating button", async () => {
    const callbacks = props();
    callbacks.canRespond.mockReturnValue(false);
    render(<EvidenceChallenge {...callbacks} />);
    await userEvent.click(screen.getByRole("button", { name: "Supported" }));
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
    const source = screen.getByRole("button", { name: "Inspect authentic source" });
    await userEvent.click(source);
    expect(callbacks.onInspect.mock.calls).toEqual([[source]]);
    await userEvent.click(screen.getByRole("button", { name: "Close challenge" }));
    expect(callbacks.onClose).toHaveBeenCalledOnce();
  });
});

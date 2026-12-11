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
const hint = "Compare the claim with the recorded source and the sample policy, then change your answer or show the recorded judgment.";
const ungraded = "Ungraded: the authentic source says “outside”, while the candidate says “within”. No score is assigned. Inspect the authentic wording before trusting a quotation.";
// Matching a source shows fidelity to its wording. It does not show that the wording is true.
const fidelity = "A quotation that matches its source is faithful to the wording. That alone does not make the statement true.";
function props(index = 0) {
  const [caseId, answer, quote] = oracle[index];
  const challenge: ResolvedChallenge = {
    anchor: { doc_id: "test-source", quote },
    exercise: { caseId, answer, quote, claim: "Test claim", explanation: "Test explanation",
      policy: "Test policy", source: "Test source", group: "facts", docId: "test-source", docType: "auth_request", digest: "test" },
  };
  return { challenge, pending: false, canRespond: vi.fn(() => true), onInspect: vi.fn(), onClose: vi.fn(), onRetry: vi.fn() };
}
// Feedback is compared paragraph by paragraph, so no sentence can be added, dropped or merged unnoticed.
const paragraphs = (status: HTMLElement) => Array.from(status.querySelectorAll("p"), p => p.textContent);
const checked = (group: HTMLElement) => within(group).getAllByRole<HTMLInputElement>("radio").filter(radio => radio.checked);

describe("EvidenceChallenge controls", () => {
  for (const [index, [id, expected]] of oracle.entries()) {
    it.each(choices)(id + " answers %s with accessible, revisable feedback", async (answer: Judgment) => {
      const callbacks = props(index);
      render(<EvidenceChallenge {...callbacks} />);
      const group = screen.getByRole("group", { name: "Judge the claim" });
      expect(within(group).getAllByRole("radio").map(radio => radio.closest("label")?.textContent)).toEqual([...choices]);
      const radio = within(group).getByRole("radio", { name: answer });
      radio.focus();
      await userEvent.keyboard(" ");
      expect(radio).toHaveFocus();
      expect(checked(group)).toEqual([radio]);
      const feedback = screen.getAllByRole("status")[0];
      expect(feedback).toHaveAttribute("aria-live", "polite");
      expect(feedback).toHaveAttribute("aria-atomic", "true");
      if (answer === expected) {
        expect(paragraphs(feedback)).toEqual([
          `Your answer: ${answer}. This matches the recorded judgment.`, "Test explanation", "You can change your answer.",
        ]);
        expect(screen.queryByRole("button", { name: /recorded judgment/ })).not.toBeInTheDocument();
      } else {
        // A different answer is named as different, without giving the recorded judgment away.
        expect(paragraphs(feedback)).toEqual([`Your answer: ${answer}. This differs from the recorded judgment.`, hint]);
        expect(feedback).not.toHaveTextContent(expected);
        expect(feedback).not.toHaveTextContent("Test explanation");
        const reveal = screen.getByRole("button", { name: "Show recorded judgment" });
        reveal.focus();
        await userEvent.keyboard("{Enter}");
        expect(reveal).toHaveFocus();
        expect(reveal).toHaveAccessibleName("Hide recorded judgment");
        expect(paragraphs(feedback)).toEqual([
          `Your answer: ${answer}. The recorded judgment is ${expected}.`, "Test explanation", "You can change your answer.",
        ]);
        expect(checked(group)).toEqual([radio]);
      }
      expect(feedback).not.toHaveTextContent(/Correct\.|Reconsider\./);
      expect(callbacks.onInspect).not.toHaveBeenCalled();
      const revision = choices.find(choice => choice !== answer)!;
      await userEvent.click(within(group).getByRole("radio", { name: revision }));
      expect(radio).not.toBeChecked();
      expect(checked(group)).toEqual([within(group).getByRole("radio", { name: revision })]);
      expect(paragraphs(feedback)[0]).toContain(`Your answer: ${revision}.`);
    });
  }

  it("moves and selects with arrow keys inside the group and leaves it with Tab", async () => {
    render(<EvidenceChallenge {...props(1)} />);
    const group = screen.getByRole("group", { name: "Judge the claim" });
    const [first, second, third] = within(group).getAllByRole("radio");
    first.focus();
    await userEvent.keyboard(" ");
    await userEvent.keyboard("{ArrowRight}");
    expect(second).toHaveFocus();
    expect(checked(group)).toEqual([second]);
    await userEvent.keyboard("{ArrowDown}");
    expect(third).toHaveFocus();
    expect(checked(group)).toEqual([third]);
    await userEvent.keyboard("{ArrowLeft}");
    expect(checked(group)).toEqual([second]);
    await userEvent.tab();
    expect(group).not.toContainElement(document.activeElement as HTMLElement);
    // The two groups never share a name, so one cannot clear the other.
    const other = screen.getByRole("group", { name: "Does the candidate match the authentic source?" });
    await userEvent.click(within(other).getByRole("radio", { name: "Matches" }));
    expect(checked(group)).toEqual([second]);
    expect(checked(other)).toHaveLength(1);
  });

  it("hides the recorded judgment again on request and keeps it shown across a second differing answer", async () => {
    render(<EvidenceChallenge {...props(0)} />);
    const feedback = screen.getAllByRole("status")[0];
    await userEvent.click(screen.getByRole("radio", { name: "Supported" }));
    await userEvent.click(screen.getByRole("button", { name: "Show recorded judgment" }));
    await userEvent.click(screen.getByRole("radio", { name: "Contradicted" }));
    expect(paragraphs(feedback)[0]).toBe("Your answer: Contradicted. The recorded judgment is Not established.");
    await userEvent.click(screen.getByRole("button", { name: "Hide recorded judgment" }));
    expect(paragraphs(feedback)).toEqual(["Your answer: Contradicted. This differs from the recorded judgment.", hint]);
  });

  // Two relations that hold whatever the recorded judgments are. They are checked over every
  // answer sequence of length two, which is the whole input space, so no sampling is involved.
  it.each(oracle.map(([id], index) => [id, index] as const))("%s: feedback depends on the current answer, not on the answers before it", async (_id, index) => {
    const shown = () => ({
      feedback: screen.getAllByRole("status").map(paragraphs),
      reveal: screen.queryByRole("button", { name: /recorded judgment/ })?.textContent ?? null,
    });
    const direct = new Map<Judgment, ReturnType<typeof shown>>();
    for (const answer of choices) {
      const view = render(<EvidenceChallenge {...props(index)} />);
      await userEvent.click(screen.getByRole("radio", { name: answer }));
      direct.set(answer, shown());
      view.unmount();
    }
    expect(new Set([...direct.values()].map(state => JSON.stringify(state))).size).toBe(choices.length);
    for (const first of choices) {
      for (const second of choices) {
        const view = render(<EvidenceChallenge {...props(index)} />);
        await userEvent.click(screen.getByRole("radio", { name: first }));
        await userEvent.click(screen.getByRole("radio", { name: second }));
        expect(shown(), `${first} then ${second}`).toEqual(direct.get(second));
        view.unmount();
      }
    }
  });

  it("the graded and the ungraded question do not affect each other, in either order", async () => {
    const shown = () => ({
      feedback: screen.getAllByRole("status").map(paragraphs),
      checked: screen.getAllByRole<HTMLInputElement>("radio").filter(radio => radio.checked).map(radio => radio.value),
    });
    // One render at a time: answer in the given order, read the panel, then take it down.
    const answered = async (order: readonly string[]) => {
      const view = render(<EvidenceChallenge {...props(1)} />);
      for (const name of order) await userEvent.click(screen.getByRole("radio", { name }));
      const state = shown();
      view.unmount();
      return state;
    };
    for (const judgment of choices) {
      for (const comparison of ["Matches", "Does not match"]) {
        const gradedFirst = await answered([judgment, comparison]);
        const ungradedFirst = await answered([comparison, judgment]);
        expect(gradedFirst.checked).toEqual([judgment, comparison]);
        expect(ungradedFirst, `${comparison} then ${judgment}`).toEqual(gradedFirst);
      }
    }
  });

  it("uses native controls only: no pressed-state buttons and no inline styles", async () => {
    render(<EvidenceChallenge {...props(1)} />);
    await userEvent.click(screen.getByRole("radio", { name: "Supported" }));
    expect(document.querySelector("[aria-pressed]")).toBeNull();
    expect(document.querySelector("[style]")).toBeNull();
    for (const button of screen.getAllByRole("button")) expect(button).toHaveAttribute("type", "button");
  });

  it("defines every judgment against the packet, in the order of the choices, before any answer", () => {
    const view = render(<EvidenceChallenge {...props()} />);
    const group = screen.getByRole("group", { name: "Judge the claim" });
    const key = document.getElementById(group.getAttribute("aria-describedby")!)!;
    expect(group).toContainElement(key);
    const lines = paragraphs(key);
    expect(lines).toEqual([
      "Supported: the packet says so.",
      "Contradicted: the packet says otherwise.",
      "Not established: the packet does not say enough.",
    ]);
    // One definition per choice, in the same order, and each one is about the packet.
    expect(lines.map(line => line!.split(":")[0])).toEqual([...choices]);
    for (const line of lines) expect(line).toMatch(/: the packet /);
    // The key comes before the options it explains and is not itself feedback.
    const firstRadio = within(group).getAllByRole("radio")[0];
    expect(key.compareDocumentPosition(firstRadio) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getAllByRole("status")[0]).toBeEmptyDOMElement();
    // The ungraded comparison is not a judgment about the packet and carries no key.
    view.unmount();
    render(<EvidenceChallenge {...props(1)} />);
    const comparison = screen.getByRole("group", { name: "Does the candidate match the authentic source?" });
    expect(comparison).not.toHaveAttribute("aria-describedby");
    expect(document.querySelectorAll(".challenge-key")).toHaveLength(1);
  });

  it("says that a quotation shows what a record says, and that this is evidence and not proof", () => {
    render(<EvidenceChallenge {...props()} />);
    const intro = screen.getByText(/^Compare an authored claim with this fictional packet\./);
    expect(intro).toHaveTextContent("A quotation shows what a record says. What a record says is evidence, not proof that it is true.");
  });

  it.each(["Matches", "Does not match"])("keeps authenticity choice %s ungraded and out of citations", async label => {
    const callbacks = props(1);
    render(<EvidenceChallenge {...callbacks} />);
    const region = screen.getByRole("region", { name: "Altered quotation: ungraded" });
    const radio = within(region).getByRole("radio", { name: label });
    await userEvent.click(radio);
    expect(radio).toBeChecked();
    const status = within(region).getByRole("status");
    expect(status).toHaveTextContent("Ungraded: the authentic source says “outside”");
    expect(paragraphs(status)).toEqual([`You chose: ${label}. ${ungraded}`, fidelity]);
    expect(status).not.toHaveTextContent(/Correct|Reconsider/);
    expect(status.textContent!.replace("No score is assigned.", "")).not.toMatch(/\b(correct|incorrect|right|wrong|scored?|recorded judgment)\b/i);
    expect(callbacks.onInspect).not.toHaveBeenCalled();
    const original = within(region).getByRole("button", { name: "Inspect original wording" });
    await userEvent.click(original);
    expect(callbacks.onInspect.mock.calls).toEqual([[original]]);
  });

  it("disables grading and citation while pending or unavailable, and resets feedback", async () => {
    const callbacks = props();
    const view = render(<EvidenceChallenge {...callbacks} />);
    await userEvent.click(screen.getByRole("radio", { name: "Supported" }));
    await userEvent.click(screen.getByRole("button", { name: "Show recorded judgment" }));
    view.rerender(<EvidenceChallenge {...callbacks} challenge={null} pending />);
    for (const label of choices) {
      expect(screen.getByRole("radio", { name: label })).toBeDisabled();
      expect(screen.getByRole("radio", { name: label })).not.toBeChecked();
    }
    expect(screen.getByRole("button", { name: "Inspect authentic source" })).toBeDisabled();
    expect(screen.queryByText(/Your answer|recorded judgment/)).not.toBeInTheDocument();
    view.rerender(<EvidenceChallenge {...callbacks} challenge={null} />);
    expect(screen.getByRole("status")).toHaveTextContent("Challenge unavailable");
    await userEvent.click(screen.getByRole("button", { name: "Retry verification" }));
    expect(callbacks.onRetry).toHaveBeenCalledOnce();
    view.rerender(<EvidenceChallenge {...callbacks} />);
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
    expect(screen.queryByRole("button", { name: /recorded judgment/ })).not.toBeInTheDocument();
  });

  it("rechecks before accepting an answer and sends only the originating button", async () => {
    const callbacks = props();
    callbacks.canRespond.mockReturnValue(false);
    render(<EvidenceChallenge {...callbacks} />);
    await userEvent.click(screen.getByRole("radio", { name: "Supported" }));
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
    expect(screen.getByRole("radio", { name: "Supported" })).not.toBeChecked();
    const source = screen.getByRole("button", { name: "Inspect authentic source" });
    await userEvent.click(source);
    expect(callbacks.onInspect.mock.calls).toEqual([[source]]);
    await userEvent.click(screen.getByRole("button", { name: "Close challenge" }));
    expect(callbacks.onClose).toHaveBeenCalledOnce();
  });

  it("rechecks before revealing the recorded judgment", async () => {
    const callbacks = props();
    render(<EvidenceChallenge {...callbacks} />);
    await userEvent.click(screen.getByRole("radio", { name: "Supported" }));
    callbacks.canRespond.mockReturnValue(false);
    await userEvent.click(screen.getByRole("button", { name: "Show recorded judgment" }));
    expect(screen.getAllByRole("status")[0]).not.toHaveTextContent("Not established");
  });
});

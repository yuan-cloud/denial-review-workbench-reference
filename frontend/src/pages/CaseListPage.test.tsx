import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { claims } from "../source-claims";
import CaseListPage from "./CaseListPage";
import type { CaseListItem } from "../types";
import escalationMeta from "../../../data/cases/case-003/meta.json?raw";
import missingMeta from "../../../data/cases/case-002/meta.json?raw";

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

function okResponse(data: unknown) {
  return { ok: true, status: 200, json: () => Promise.resolve(data) };
}

function errorResponse(status: number, detail?: string) {
  return {
    ok: false,
    status,
    json: () => Promise.resolve(detail ? { detail } : {}),
  };
}

const fullCases = [
  {
    case_id: "case-001",
    facility_id: "facility-a",
    scenario_title: "Authorization already approved",
    expected_path_type: "approval",
    summary: "Happy-path packet with all documentation present.",
  },
  {
    case_id: "case-002",
    facility_id: "facility-a",
    scenario_title: "Missing physician order",
    expected_path_type: "missing_documents",
    summary: "Packet missing a physician order for PT authorization.",
  },
] satisfies CaseListItem[];

beforeEach(() => {
  mockFetch.mockReset();
});

describe("CaseListPage", () => {
  it("offers the three known samples and leaves unknown cases unavailable", async () => {
    const onSelectCase = vi.fn();
    const onExploreSample = vi.fn();
    mockFetch.mockResolvedValueOnce(okResponse([...fullCases, { ...fullCases[0], case_id: "case-003" }, { ...fullCases[0], case_id: "case-004" }]));
    render(<CaseListPage onSelectCase={onSelectCase} onExploreSample={onExploreSample} />);
    for (const id of ["case-001", "case-002", "case-003"]) {
      await userEvent.click(await screen.findByRole("button", { name: `Explore sample for ${id}` }));
    }
    expect(onExploreSample.mock.calls).toEqual([["case-001"], ["case-002"], ["case-003"]]);
    expect(screen.getByText("Payer authorization received")).toBeVisible();
    expect(onSelectCase).not.toHaveBeenCalled();
    expect(screen.getByText("Sample preview unavailable")).toBeVisible();
    expect(screen.queryByRole("button", { name: /run review|approve|replay/i })).not.toBeInTheDocument();
    expect(mockFetch.mock.calls).toEqual([["http://localhost:8000/cases"]]);
  });

  it("does not expose backend repair details on public queue failure", async () => {
    mockFetch.mockResolvedValueOnce(errorResponse(500, "cp data/private source"));
    render(<CaseListPage onSelectCase={() => {}} />);
    expect(await screen.findByText("Case queue unavailable")).toBeInTheDocument();
    expect(screen.queryByText(/cp data/)).not.toBeInTheDocument();
  });

  it.each([
    ["an object", {}],
    ["a list without case ids", [{ facility_id: "facility-a" }]],
    ["a case whose scenario title is not text", [{ ...fullCases[0], scenario_title: { text: "x" } }]],
    ["a case whose summary is a list", [{ ...fullCases[0], summary: ["x"] }]],
    ["a case whose facility is a number", [{ ...fullCases[0], facility_id: 7 }]],
    ["a case without a path type", [{ ...fullCases[0], expected_path_type: undefined }]],
    ["one case listed twice", [fullCases[0], { ...fullCases[0] }]],
  ])("shows a recoverable, announced failure when the public queue response is %s", async (_name, payload) => {
    mockFetch.mockResolvedValueOnce(okResponse(payload));
    render(<CaseListPage onSelectCase={() => {}} />);
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Case queue unavailable");
    expect(alert).toHaveTextContent("The queue could not be loaded. Please retry.");
    expect(alert).not.toHaveTextContent("expected format");
    mockFetch.mockResolvedValueOnce(okResponse(fullCases));
    await userEvent.click(screen.getByRole("button", { name: "Retry case queue" }));
    expect(await screen.findByRole("button", { name: "Explore sample for case-002" })).toBeVisible();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    // The Retry control is gone; focus rests on the queue heading, not the page body.
    expect(screen.getByRole("heading", { name: "Case Queue" }).closest("#case-queue")).toHaveFocus();
  });

  it.each([
    ["an object", {}],
    ["a case whose summary is not text", [{ ...fullCases[0], summary: { text: "x" } }]],
    ["one case listed twice", [fullCases[0], { ...fullCases[0] }]],
  ])("operator mode: a 200 response that is %s shows the queue error with its reason, renders no row and retries", async (_name, payload) => {
    mockFetch.mockResolvedValueOnce(okResponse(payload));
    render(<CaseListPage operatorMode={true} onSelectCase={() => {}} />);
    expect(await screen.findByText("Case queue unavailable")).toBeVisible();
    expect(screen.getByText("The queue could not be loaded. Please retry.")).toBeVisible();
    expect(screen.getByText("The case list response was not in the expected format.")).toBeVisible();
    // The operator page keeps its own markup: no public alert, and nothing from the bad rows.
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Run Review" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Explore sample/ })).not.toBeInTheDocument();
    mockFetch.mockResolvedValueOnce(okResponse(fullCases));
    await userEvent.click(screen.getByRole("button", { name: "Retry case queue" }));
    expect(await screen.findAllByRole("button", { name: "Run Review" })).toHaveLength(2);
    expect(screen.queryByText("Case queue unavailable")).not.toBeInTheDocument();
    expect(mockFetch.mock.calls).toEqual([["http://localhost:8000/cases"], ["http://localhost:8000/cases"]]);
  });

  it.each(["constructor", "toString", "__proto__", "hasOwnProperty"])("shows path type %s as written, not as a blank label read from Object.prototype", async path => {
    mockFetch.mockResolvedValueOnce(okResponse([{ ...fullCases[1], expected_path_type: path }]));
    render(<CaseListPage onSelectCase={() => {}} />);
    const row = (await screen.findByRole("cell", { name: "case-002" })).closest("tr")!;
    expect(within(row).getByRole("cell", { name: path })).toBeVisible();
    expect(row.querySelector(".workbench-status-pill")).toBeNull();
  });

  it("lists public cases as cards with a labelled path on narrow screens, and never in operator mode", async () => {
    Object.defineProperty(window, "matchMedia", { configurable: true, value: (query: string) => ({
      matches: query === "(max-width: 899px)", addEventListener() {}, removeEventListener() {},
    }) });
    try {
      const three = [...fullCases, { ...fullCases[0], case_id: "case-003", scenario_title: "Conflicting denial reasons", expected_path_type: "escalation" }];
      mockFetch.mockResolvedValue(okResponse(three));
      const view = render(<CaseListPage onSelectCase={() => {}} />);
      const cards = await screen.findAllByRole("listitem");
      expect(screen.queryByRole("table")).not.toBeInTheDocument();
      expect(cards.map(card => card.getAttribute("aria-label"))).toEqual(["case-001", "case-002", "case-003"]);
      // Each card names what its pill is: a visible "Path" label, then the path.
      expect(cards.map(card => Array.from(card.querySelector(".sample-card-path")!.children, child => child.textContent)))
        .toEqual([["Path", "Pending review"], ["Path", "Missing Docs"], ["Path", "Escalation"]]);
      // Case 001 is authorized by the payer and still pending in the workbench: it is not shown as approved.
      expect(within(cards[0]).queryByText("Approval")).not.toBeInTheDocument();
      expect(within(cards[0]).getByRole("heading", { level: 3 })).toHaveTextContent("Payer authorization received");
      for (const [index, card] of cards.entries()) {
        expect(within(card).getByRole("button", { name: `Explore sample for ${three[index].case_id}` })).toBeVisible();
      }
      view.unmount();
      render(<CaseListPage operatorMode={true} onSelectCase={() => {}} />);
      expect(await screen.findByRole("table")).toBeVisible();
      expect(screen.queryByRole("listitem")).not.toBeInTheDocument();
      expect(document.querySelector(".sample-card-path")).toBeNull();
    } finally {
      delete (window as { matchMedia?: unknown }).matchMedia;
    }
  });

  it("describes the public case-002 sample by which record states what, even if the backend still serves the earlier summary", async () => {
    // The shipped meta.json already carries the attributed sentence; the page does not depend on that.
    expect((JSON.parse(missingMeta) as CaseListItem).summary).toBe(claims.queueCase002.text);
    const earlier = "Denial cites a missing signed physician order and progress notes outside the 30-day window.";
    const served: CaseListItem = { ...JSON.parse(missingMeta), summary: earlier };
    mockFetch.mockResolvedValueOnce(okResponse([served]));
    const view = render(<CaseListPage onSelectCase={() => {}} onExploreSample={() => {}} />);
    expect(await screen.findByText(claims.queueCase002.text)).toBeVisible();
    expect(screen.queryByText(earlier)).not.toBeInTheDocument();
    expect(claims.queueCase002.text).toMatch(/^The denial letter requires .* The clinical notes say /);
    view.unmount();
    // The operator list shows what the backend recorded.
    mockFetch.mockResolvedValueOnce(okResponse([served]));
    render(<CaseListPage operatorMode={true} onSelectCase={() => {}} />);
    expect(await screen.findByText(earlier)).toBeVisible();
    expect(screen.queryByText(claims.queueCase002.text)).not.toBeInTheDocument();
  });

  it("shows two denial reasons in the public case-003 queue and preserves the recorded operator title and summary", async () => {
    const recorded: CaseListItem = JSON.parse(escalationMeta);
    expect(recorded.scenario_title).toBe("Conflicting denial reasons");
    // The recorded summary no longer says the issues themselves conflict; it attributes the word to the letter.
    expect(recorded.summary).not.toMatch(/issues conflict/);
    expect(recorded.summary).toContain("directs conflicting cases to compliance review. The saved findings flag this case for escalation.");
    const attributed = claims.queueCase003.text;
    expect(recorded.summary).not.toBe(attributed);
    try {
      for (const cards of [false, true]) {
        Object.defineProperty(window, "matchMedia", { configurable: true, value: (query: string) => ({
          matches: cards && query === "(max-width: 899px)", addEventListener() {}, removeEventListener() {},
        }) });
        mockFetch.mockResolvedValueOnce(okResponse([recorded]));
        const view = render(<CaseListPage onSelectCase={() => {}} onExploreSample={() => {}} />);
        expect(await screen.findByText(attributed)).toBeVisible();
        expect(screen.queryAllByRole("listitem")).toHaveLength(cards ? 1 : 0);
        expect(screen.queryByText(recorded.summary)).not.toBeInTheDocument();
        expect(screen.getByRole(cards ? "heading" : "cell", { name: "Two denial reasons" })).toBeVisible();
        expect(screen.queryByText(recorded.scenario_title)).not.toBeInTheDocument();
        expect(screen.getByText("Escalation")).toBeVisible();
        view.unmount();
      }
    } finally {
      delete (window as { matchMedia?: unknown }).matchMedia;
    }
    mockFetch.mockResolvedValueOnce(okResponse([recorded]));
    render(<CaseListPage operatorMode={true} onSelectCase={() => {}} />);
    expect(await screen.findByText(recorded.summary)).toBeVisible();
    expect(screen.getByRole("cell", { name: recorded.scenario_title })).toBeVisible();
    expect(screen.queryByText("Two denial reasons")).not.toBeInTheDocument();
    expect(screen.queryByText(attributed)).not.toBeInTheDocument();
  });

  it("offers a retry when the public queue is empty", async () => {
    mockFetch.mockResolvedValueOnce(okResponse([]));
    render(<CaseListPage onSelectCase={() => {}} />);
    expect(await screen.findByRole("status")).toHaveTextContent("No cases available. Please try again later.");
    mockFetch.mockResolvedValueOnce(okResponse(fullCases));
    await userEvent.click(screen.getByRole("button", { name: "Retry case queue" }));
    expect(await screen.findByRole("button", { name: "Explore sample for case-001" })).toBeVisible();
    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("heading", { name: "Case Queue" }).closest("#case-queue")).toHaveFocus();
  });

  it("renders title", async () => {
    mockFetch.mockResolvedValueOnce(okResponse(fullCases));
    render(<CaseListPage operatorMode={true} onSelectCase={() => {}} />);
    expect(screen.getByText("Denial Review Workbench")).toBeInTheDocument();
    await screen.findByText("case-001");
  });

  it("shows loading state before cases arrive", () => {
    // Never resolve to keep the loading state
    mockFetch.mockReturnValueOnce(new Promise(() => {}));
    render(<CaseListPage operatorMode={true} onSelectCase={() => {}} />);

    expect(screen.getByText(/Loading case queue/)).toBeInTheDocument();
    expect(screen.getByText(/Loading cases/)).toBeInTheDocument();
  });

  it("fetches and displays cases with metadata", async () => {
    mockFetch.mockResolvedValueOnce(okResponse(fullCases));
    render(<CaseListPage operatorMode={true} onSelectCase={() => {}} />);

    await waitFor(() => {
      expect(screen.getByText("case-001")).toBeInTheDocument();
      expect(screen.getByText("case-002")).toBeInTheDocument();
      // Both cases share facility-a
      expect(screen.getAllByText("facility-a")).toHaveLength(2);
      expect(screen.getByText("Authorization already approved")).toBeInTheDocument();
      expect(screen.getByText("Missing physician order")).toBeInTheDocument();
      expect(screen.getByText("Approval")).toBeInTheDocument();
      expect(screen.getByText("Missing Docs")).toBeInTheDocument();
    });
  });

  it("renders dense table header columns", async () => {
    mockFetch.mockResolvedValueOnce(okResponse(fullCases));
    render(<CaseListPage operatorMode={true} onSelectCase={() => {}} />);

    await waitFor(() => {
      expect(screen.getByText("Case")).toBeInTheDocument();
      expect(screen.getByText("Facility")).toBeInTheDocument();
      expect(screen.getByText("Scenario")).toBeInTheDocument();
      expect(screen.getByText("Path")).toBeInTheDocument();
      expect(screen.getByText("Summary")).toBeInTheDocument();
      expect(screen.getByText("Action")).toBeInTheDocument();
    });
  });

  it("shows empty-queue message when no cases returned", async () => {
    mockFetch.mockResolvedValueOnce(okResponse([]));
    render(<CaseListPage operatorMode={true} onSelectCase={() => {}} />);

    await waitFor(() => {
      expect(screen.getByText(/No cases available/)).toBeInTheDocument();
    });
    // Table should not be rendered
    expect(screen.queryByText("Facility")).not.toBeInTheDocument();
  });

  it("shows fetch error when loading cases fails", async () => {
    mockFetch.mockResolvedValueOnce(errorResponse(500));
    render(<CaseListPage operatorMode={true} onSelectCase={() => {}} />);

    await waitFor(() => {
      expect(screen.getByText("Case queue unavailable")).toBeInTheDocument();
      expect(screen.getByText(/Case queue unavailable \(500\)/)).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Retry case queue" })).toBeInTheDocument();
    });
  });

  it("retries queue load after an initial fetch failure", async () => {
    mockFetch.mockResolvedValueOnce(errorResponse(500));
    render(<CaseListPage operatorMode={true} onSelectCase={() => {}} />);

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Retry case queue" })).toBeInTheDocument();
    });

    mockFetch.mockResolvedValueOnce(okResponse(fullCases));
    await userEvent.click(screen.getByRole("button", { name: "Retry case queue" }));

    await waitFor(() => {
      expect(screen.getByText("case-001")).toBeInTheDocument();
      expect(screen.queryByText("Case queue unavailable")).not.toBeInTheDocument();
    });
  });

  it("calls onSelectCase after successful run", async () => {
    const onSelectCase = vi.fn();
    mockFetch.mockResolvedValueOnce(okResponse(fullCases));

    render(<CaseListPage operatorMode={true} onSelectCase={onSelectCase} />);

    await waitFor(() => {
      expect(screen.getByText("case-001")).toBeInTheDocument();
    });

    mockFetch.mockResolvedValueOnce(
      okResponse({
        run_id: "run-1",
        case_id: "case-001",
        status: "approval_requested",
      })
    );

    // Click the first Run Review button
    const buttons = screen.getAllByText("Run Review");
    await userEvent.click(buttons[0]);

    await waitFor(() => {
      expect(onSelectCase).toHaveBeenCalledWith("case-001", "run-1");
    });
  });

  it("shows row-scoped Analyzing state without disabling other rows", async () => {
    mockFetch.mockResolvedValueOnce(okResponse(fullCases));

    render(<CaseListPage operatorMode={true} onSelectCase={() => {}} />);

    await waitFor(() => {
      expect(screen.getByText("case-001")).toBeInTheDocument();
    });

    // Make postRun hang
    mockFetch.mockReturnValueOnce(new Promise(() => {}));

    const buttons = screen.getAllByText("Run Review");
    await userEvent.click(buttons[0]);

    // Row being analyzed
    expect(screen.getByText("Analyzing\u2026")).toBeInTheDocument();
    expect(screen.getByText(/Analyzing case-001/)).toBeInTheDocument();

    // The second Run Review button remains enabled
    const remainingButtons = screen.getAllByText("Run Review");
    expect(remainingButtons.length).toBe(1); // case-002 still has "Run Review"
    expect(remainingButtons[0]).not.toBeDisabled();
  });

  it("shows row-scoped error on run failure", async () => {
    mockFetch.mockResolvedValueOnce(okResponse(fullCases));

    render(<CaseListPage operatorMode={true} onSelectCase={() => {}} />);

    await waitFor(() => {
      expect(screen.getByText("case-001")).toBeInTheDocument();
    });

    mockFetch.mockResolvedValueOnce(
      errorResponse(422, "Pipeline could not finish this review request")
    );

    const buttons = screen.getAllByText("Run Review");
    await userEvent.click(buttons[0]);

    await waitFor(() => {
      // Error shown inline on the row while preserving the case summary
      expect(
        screen.getByText("Pipeline could not finish this review request")
      ).toBeInTheDocument();
      expect(
        screen.getByText("Happy-path packet with all documentation present.")
      ).toBeInTheDocument();
    });

    // Other row still shows its summary unaffected
    expect(
      screen.getByText("Packet missing a physician order for PT authorization.")
    ).toBeInTheDocument();
  });

  it("shows case count in queue description", async () => {
    mockFetch.mockResolvedValueOnce(okResponse(fullCases));
    render(<CaseListPage operatorMode={true} onSelectCase={() => {}} />);

    await waitFor(() => {
      expect(screen.getByText("2 cases available for review.")).toBeInTheDocument();
    });
  });
});

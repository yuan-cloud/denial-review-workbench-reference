import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, it, expect, vi, beforeEach } from "vitest";
import CaseListPage from "./CaseListPage";
import type { CaseListItem } from "../types";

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

// Approval identity and unresolved outcomes in the editor.
//
// All server answers here are mocked fetch responses. They check what the page does with
// the machine-readable outcomes; they do not exercise a real server or a real disk.
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import RunPage from "./RunPage";
import { ApiError, getRun } from "../api";
import { getApprovalKey, peekApprovalKey, clearApprovalKey } from "../approvalKey";
import contract from "../test/approval-contract.json";
import type { RunStatus } from "../types";

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

const ok = (data: unknown) => ({ ok: true, status: 200, json: () => Promise.resolve(data) });
const failure = (status: number, body: Record<string, unknown>) => ({
  ok: false,
  status,
  json: () => Promise.resolve(body),
});
const unresolvedBody = {
  detail: "Approval durability is not confirmed. Do not retry.",
  outcome: "unresolved",
  reason: "sync_failed_after_write",
  retry: "operator",
};
const baseRun = {
  run_id: "run-1",
  case_id: "case-001",
  facility_id: "fac-1",
  status: "approval_requested",
  approval_state: { state: "none", reason: null, basis: null },
  documents: [{ doc_id: "denial-letter", type: "denial_letter", text: "Denied for PT." }],
  retrieved_policy_sections: [],
  facts: {
    payer: "Acme",
    service_requested: "PT",
    denial_reason: "not medically necessary",
    required_documents: [],
    confidence: 0.85,
    evidence_refs: [],
  },
  findings: {
    missing_items: [],
    conflicts: [],
    appeal_basis: null,
    should_escalate: false,
    evidence_refs: [],
  },
  recommendation: {
    action_type: "approve_or_proceed",
    rationale: "Looks fine.",
    draft_text: "Draft text.",
  },
  events: [],
  is_replay_response: false,
} as unknown as RunStatus;

const approvedRun = { ...baseRun, status: "approved", approval_state: { state: "committed", basis: "automatic", reason: null } } as RunStatus;

function postCalls() {
  return mockFetch.mock.calls.filter(([url]) => String(url).endsWith("/approve"));
}

beforeEach(() => {
  window.sessionStorage.clear();
  mockFetch.mockReset();
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
    configurable: true,
    value: vi.fn(),
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("approval key identity", () => {
  it("is one key per run, stable across calls and survives a fresh module read", () => {
    const first = getApprovalKey("run-1");
    expect(getApprovalKey("run-1")).toBe(first);
    expect(peekApprovalKey("run-1")).toBe(first);
    expect(window.sessionStorage.getItem("drw.approval-key.v1.run-1")).toBe(first);
    expect(getApprovalKey("run-2")).not.toBe(first);
    clearApprovalKey("run-1");
    expect(peekApprovalKey("run-1")).toBeNull();
  });

  it("falls back to memory when sessionStorage throws, and stays stable", () => {
    const broken = () => {
      throw new Error("storage blocked");
    };
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(broken);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(broken);
    vi.spyOn(Storage.prototype, "removeItem").mockImplementation(broken);
    const key = getApprovalKey("run-mem");
    expect(getApprovalKey("run-mem")).toBe(key);
    clearApprovalKey("run-mem");
    expect(peekApprovalKey("run-mem")).toBeNull();
  });

  it("keeps the same key when the draft is edited between attempts", async () => {
    mockFetch.mockResolvedValueOnce(ok(baseRun));
    render(<RunPage caseId="case-001" runId="run-1" onBack={() => {}} />);
    await screen.findByRole("button", { name: "Approve" });

    mockFetch.mockResolvedValueOnce(
      failure(503, { detail: "not persisted", outcome: "not_committed", reason: "pre_write_failure", retry: "same_key" })
    );
    await userEvent.click(screen.getByRole("button", { name: "Approve" }));
    await screen.findByText("Approval did not complete");

    const draft = screen.getByRole("textbox");
    await userEvent.clear(draft);
    await userEvent.type(draft, "An edited draft.");
    mockFetch.mockResolvedValueOnce(ok(approvedRun));
    await userEvent.click(screen.getByRole("button", { name: "Approve" }));
    await screen.findByText("Approved ✓");

    const [first, second] = postCalls();
    expect(first[1].headers["Idempotency-Key"]).toBe(second[1].headers["Idempotency-Key"]);
    expect(JSON.parse(first[1].body).draft_text).toBe("Draft text.");
    expect(JSON.parse(second[1].body).draft_text).toBe("An edited draft.");
    expect(peekApprovalKey("run-1")).toBeNull(); // cleared only after the server confirmed
  });

  it("reuses the stored key after a reload (remount) of the same run", async () => {
    mockFetch.mockResolvedValueOnce(ok(baseRun));
    const first = render(<RunPage caseId="case-001" runId="run-1" onBack={() => {}} />);
    await screen.findByRole("button", { name: "Approve" });
    mockFetch.mockResolvedValueOnce(
      failure(503, { detail: "not persisted", outcome: "not_committed", reason: "pre_write_failure", retry: "same_key" })
    );
    await userEvent.click(screen.getByRole("button", { name: "Approve" }));
    await screen.findByText("Approval did not complete");
    const originalKey = postCalls()[0][1].headers["Idempotency-Key"];
    first.unmount();

    mockFetch.mockResolvedValueOnce(ok(baseRun));
    render(<RunPage caseId="case-001" runId="run-1" onBack={() => {}} />);
    await screen.findByRole("button", { name: "Approve" });
    mockFetch.mockImplementation(() => Promise.resolve(ok(approvedRun)));
    await userEvent.click(screen.getByRole("button", { name: "Approve" }));
    await screen.findByText("Approved ✓");
    const posts = postCalls();
    expect(posts[posts.length - 1][1].headers["Idempotency-Key"]).toBe(originalKey);
  });
});

describe("machine-readable outcomes", () => {
  it("ApiError carries outcome, reason and retry and keeps a string detail", async () => {
    mockFetch.mockResolvedValueOnce(failure(409, { detail: "Run already approved", outcome: "conflict", reason: "already_approved", retry: "never" }));
    const error = await getRun("run-1").catch((e) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error.outcome).toBe("conflict");
    expect(error.reason).toBe("already_approved");
    expect(error.retry).toBe("never");
    expect(error.detail).toBe("Run already approved");
  });

  it("ignores unknown outcome values and older servers that send only detail", async () => {
    mockFetch.mockResolvedValueOnce(failure(503, { detail: "old server", outcome: "maybe", retry: "soon" }));
    const unknown = await getRun("run-1").catch((e) => e);
    expect([unknown.outcome, unknown.retry, unknown.detail]).toEqual([null, null, "old server"]);
    mockFetch.mockResolvedValueOnce(failure(503, { detail: "old server" }));
    const plain = await getRun("run-1").catch((e) => e);
    expect([plain.outcome, plain.reason, plain.retry]).toEqual([null, null, null]);
  });


});

describe("unresolved approval blocks further action", () => {
  it("disables approve and the draft after an unresolved answer and never posts again", async () => {
    mockFetch.mockResolvedValueOnce(ok(baseRun));
    render(<RunPage caseId="case-001" runId="run-1" onBack={() => {}} />);
    await screen.findByRole("button", { name: "Approve" });

    mockFetch.mockResolvedValueOnce(failure(503, unresolvedBody));
    await userEvent.click(screen.getByRole("button", { name: "Approve" }));
    await screen.findByRole("button", { name: "Approval unconfirmed" });

    const button = screen.getByRole("button", { name: "Approval unconfirmed" });
    expect(button).toBeDisabled();
    expect(screen.getByRole("textbox")).toBeDisabled();
    expect(screen.getByText(/Reason: sync_failed_after_write/)).toBeInTheDocument();
    await userEvent.click(button);
    expect(postCalls()).toHaveLength(1);
    expect(screen.queryByText("Approved ✓")).not.toBeInTheDocument();
  });

  it("keeps the key after an unresolved answer so no other key can be minted", async () => {
    mockFetch.mockResolvedValueOnce(ok(baseRun));
    render(<RunPage caseId="case-001" runId="run-1" onBack={() => {}} />);
    await screen.findByRole("button", { name: "Approve" });
    mockFetch.mockResolvedValueOnce(failure(503, unresolvedBody));
    await userEvent.click(screen.getByRole("button", { name: "Approve" }));
    await screen.findByRole("button", { name: "Approval unconfirmed" });
    expect(peekApprovalKey("run-1")).toBe(postCalls()[0][1].headers["Idempotency-Key"]);
  });

  // Expected labels come from the approval contract, independently of the response body.
  const expected = {
    pending: "Approve",
    committed: "Approved ✓",
    operator_attested: "Approval attested by operator",
    unverified_no_record: "Approval record unverified",
    unsafe_mismatch: "Approval unconfirmed",
    unresolved_with_event: "Approval unconfirmed",
    unresolved_without_event: "Approval unconfirmed",
  } satisfies Record<keyof typeof contract, string>;

  it.each(Object.keys(expected) as (keyof typeof expected)[])("projects %s on GET and replay", async (name) => {
    const row = contract[name];
    mockFetch.mockResolvedValueOnce(ok(row.get.body)).mockResolvedValueOnce(ok(row.replay.body));
    render(<RunPage caseId={row.get.body.case_id} runId="run-contract" onBack={() => {}} />);
    const check = () => {
      expect(screen.getAllByText(expected[name]).length).toBeGreaterThan(0);
      if (name === "pending") expect(screen.getByRole("button", { name: "Approve" })).toBeEnabled();
      else expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
      if (name === "unresolved_without_event") {
        expect(screen.getByRole("button", { name: "Approval unconfirmed" })).toBeDisabled();
        expect(screen.getByRole("textbox")).toBeDisabled();
      }
      if (name !== "committed") expect(screen.queryByText("Approved ✓")).toBeNull();
    };
    await waitFor(check);
    await userEvent.click(screen.getByRole("button", { name: "Replay from JSONL" }));
    await screen.findByRole("button", { name: "Refresh replay" });
    check();
    expect(mockFetch.mock.calls.map(([url, init]) => [new URL(url).pathname, init?.method ?? "GET"])).toEqual([
      ["/runs/run-contract", "GET"], ["/runs/run-contract/replay", "GET"],
    ]);
  });

  it.each([
    [503, "not_committed", "operator"],
    [409, "conflict", "operator"],
    [409, "conflict", "never"],
    [503, "unresolved", "status"],
  ])("does not offer another POST after %s/%s/%s", async (status, outcome, retry) => {
    mockFetch.mockResolvedValueOnce(ok(baseRun)).mockResolvedValueOnce(failure(Number(status), { outcome, retry }));
    render(<RunPage caseId="case-001" runId="run-1" onBack={() => {}} />);
    await userEvent.click(await screen.findByRole("button", { name: "Approve" }));
    const blocked = await screen.findByRole("button", { name: "Approval unconfirmed" });
    expect(blocked).toBeDisabled();
    await userEvent.click(blocked);
    expect(postCalls()).toHaveLength(1);
    expect(peekApprovalKey("run-1")).toBe(postCalls()[0][1].headers["Idempotency-Key"]);
  });

  it("makes no status read for an unapproved run with no stored key", async () => {
    mockFetch.mockResolvedValueOnce(ok(baseRun));
    render(<RunPage caseId="case-001" runId="run-1" onBack={() => {}} />);
    await screen.findByRole("button", { name: "Approve" });
    expect(mockFetch.mock.calls.some(([u]) => String(u).endsWith("/approval-status"))).toBe(false);
  });

  it("does not let one run's unresolved state block another run", async () => {
    mockFetch.mockResolvedValueOnce(ok(baseRun));
    const view = render(<RunPage caseId="case-001" runId="run-1" onBack={() => {}} />);
    await screen.findByRole("button", { name: "Approve" });
    mockFetch.mockResolvedValueOnce(failure(503, unresolvedBody));
    await userEvent.click(screen.getByRole("button", { name: "Approve" }));
    await screen.findByRole("button", { name: "Approval unconfirmed" });

    mockFetch.mockResolvedValueOnce(ok({ ...baseRun, run_id: "run-2", case_id: "case-002" }));
    view.rerender(<RunPage caseId="case-002" runId="run-2" onBack={() => {}} />);
    const approve = await screen.findByRole("button", { name: "Approve" });
    expect(approve).toBeEnabled();
  });
});

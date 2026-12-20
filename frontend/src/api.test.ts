import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  ApiError,
  getCases,
  getPublicPreview,
  getSavedSample,
  getReplay,
  getRun,
  postApprove,
  postRun,
  resolveApiBase,
} from "./api";
import payerMock from "../../data/cases/case-001/mock_run.json?raw";
import escalatedMock from "../../data/cases/case-003/mock_run.json?raw";
import payerFixture from "./case-001.preview.json?raw";
import escalatedFixture from "./case-003.preview.json?raw";
import type { CaseListItem, EvidenceRef, RunStatus } from "./types";
import sampleJson from "../../data/cases/case-002/saved_demo_run.json?raw";

const savedSample = JSON.parse(sampleJson);

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

beforeEach(() => {
  mockFetch.mockReset();
});

function okResponse(data: unknown) {
  return { ok: true, status: 200, json: () => Promise.resolve(data) };
}

function errorResponse(status: number, data: unknown = {}) {
  return { ok: false, status, json: () => Promise.resolve(data) };
}

describe("resolveApiBase", () => {
  it("uses localhost default when value is unset", () => {
    expect(resolveApiBase()).toBe("http://localhost:8000");
  });

  it("resolves the public root base to same-origin request paths", () => {
    expect(resolveApiBase("/")).toBe("");
  });

  it("trims trailing slash from configured base", () => {
    expect(resolveApiBase("http://example.test/api/")).toBe(
      "http://example.test/api"
    );
  });
});

describe("getCases", () => {
  it("fetches /cases and returns list", async () => {
    const data = [
      {
        case_id: "case-001",
        facility_id: "facility-a",
        scenario_title: "Authorization already approved",
        expected_path_type: "approval",
        summary: "Happy-path packet with all required documentation present.",
      },
      {
        case_id: "case-002",
        facility_id: "facility-a",
        scenario_title: "Missing supporting documentation",
        expected_path_type: "missing_documents",
        summary: "Signed physician order missing and progress notes are stale.",
      },
    ] satisfies CaseListItem[];
    mockFetch.mockResolvedValueOnce(okResponse(data));

    const result = await getCases();
    expect(result).toEqual(data);
    expect(mockFetch).toHaveBeenCalledWith("http://localhost:8000/cases");
  });

  it.each([
    ["an object", {}],
    ["an error envelope", { detail: "upstream unavailable" }],
    ["null", null],
    ["a string", "<!doctype html>"],
    ["a list of non-objects", [1, 2]],
    ["an item without a case id", [{ facility_id: "facility-a", scenario_title: "x", expected_path_type: "approval", summary: "y" }]],
    ["an item with a blank case id", [{ case_id: " ", facility_id: "facility-a", scenario_title: "x", expected_path_type: "approval", summary: "y" }]],
    ["a list holding null", [null]],
    ["an item whose facility is a number", [{ case_id: "case-001", facility_id: 7, scenario_title: "x", expected_path_type: "approval", summary: "y" }]],
    ["an item whose scenario title is an object", [{ case_id: "case-001", facility_id: "facility-a", scenario_title: { text: "x" }, expected_path_type: "approval", summary: "y" }]],
    ["an item without a path type", [{ case_id: "case-001", facility_id: "facility-a", scenario_title: "x", summary: "y" }]],
    ["an item whose path type is a list", [{ case_id: "case-001", facility_id: "facility-a", scenario_title: "x", expected_path_type: ["approval"], summary: "y" }]],
    ["an item whose summary is null", [{ case_id: "case-001", facility_id: "facility-a", scenario_title: "x", expected_path_type: "approval", summary: null }]],
    ["an item whose summary is a list", [{ case_id: "case-001", facility_id: "facility-a", scenario_title: "x", expected_path_type: "approval", summary: ["y"] }]],
    ["one well-formed item followed by a malformed one", [
      { case_id: "case-001", facility_id: "facility-a", scenario_title: "x", expected_path_type: "approval", summary: "y" },
      { case_id: "case-002", facility_id: "facility-a", scenario_title: "x", expected_path_type: "approval" },
    ]],
    ["one case listed twice", [
      { case_id: "case-001", facility_id: "facility-a", scenario_title: "x", expected_path_type: "approval", summary: "y" },
      { case_id: "case-001", facility_id: "facility-a", scenario_title: "z", expected_path_type: "escalation", summary: "w" },
    ]],
  ])("rejects a successful response that is %s", async (_name, payload) => {
    mockFetch.mockResolvedValueOnce(okResponse(payload));
    await expect(getCases()).rejects.toThrow("The case list response was not in the expected format.");
  });

  it("accepts an empty list and a path type it does not know", async () => {
    mockFetch.mockResolvedValueOnce(okResponse([]));
    expect(await getCases()).toEqual([]);
    const future = [{ case_id: "case-009", facility_id: "facility-a", scenario_title: "x", expected_path_type: "new_path", summary: "y" }];
    mockFetch.mockResolvedValueOnce(okResponse(future));
    expect(await getCases()).toEqual(future);
    // Text the queue only displays may be empty, and fields the queue does not read are left alone.
    const sparse = [{ case_id: "case-010", facility_id: "", scenario_title: "", expected_path_type: "__proto__", summary: "", extra: { nested: true } }];
    mockFetch.mockResolvedValueOnce(okResponse(sparse));
    expect(await getCases()).toEqual(sparse);
  });

  it("throws ApiError with backend detail when present", async () => {
    mockFetch.mockResolvedValueOnce(
      errorResponse(500, { detail: "case list unavailable" })
    );

    let error: unknown;
    try {
      await getCases();
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(ApiError);
    const apiError = error as ApiError;
    expect(apiError.status).toBe(500);
    expect(apiError.detail).toBe("case list unavailable");
    expect(apiError.path).toBe("/cases");
    expect(apiError.method).toBe("GET");
    expect(apiError.message).toBe(
      "GET /cases failed: 500 (case list unavailable)"
    );
  });
});

describe("getSavedSample", () => {
  it("returns only the validated top-level snapshot using the sample GET", async () => {
    mockFetch.mockResolvedValueOnce(okResponse(savedSample));
    const sample = await getSavedSample("case-002");
    expect(sample.documents).toEqual(savedSample.documents);
    expect(sample.recommendation).toEqual(savedSample.recommendation);
    expect(sample).not.toHaveProperty("events");
    expect(sample).not.toHaveProperty("status");
    expect(sample).not.toHaveProperty("is_replay_response");
    expect(mockFetch.mock.calls).toEqual([["http://localhost:8000/demo-fallback/case-002"]]);
  });

  it.each([
    null, {}, { ...savedSample, case_id: "case-001" },
    { ...savedSample, facility_id: "-" },
    { ...savedSample, documents: [] },
    { ...savedSample, documents: [{ doc_id: "bad", type: "unknown", text: "text" }] },
    { ...savedSample, documents: [{ doc_id: "bad", type: ["denial_letter"], text: "text" }] },
    { ...savedSample, documents: [savedSample.documents[0], savedSample.documents[0]] },
    { ...savedSample, retrieved_policy_sections: [1] },
    { ...savedSample, facts: null },
    { ...savedSample, facts: { ...savedSample.facts, confidence: 1.5 } },
    { ...savedSample, facts: { ...savedSample.facts, confidence: NaN } },
    { ...savedSample, facts: { ...savedSample.facts, evidence_refs: [{ doc_id: "notes", quote: null }] } },
    { ...savedSample, findings: { ...savedSample.findings, missing_items: [null] } },
    { ...savedSample, recommendation: { rationale: "Incomplete" } },
  ])("rejects malformed presentation data %# without operational fallback", async (payload) => {
    mockFetch.mockResolvedValueOnce(okResponse(payload));
    await expect(getSavedSample()).rejects.toThrow("The sample could not be displayed");
    expect(mockFetch.mock.calls).toEqual([["http://localhost:8000/demo-fallback/case-002"]]);
  });

  it.each([404, 500])("propagates HTTP %s without fallback", async (status) => {
    mockFetch.mockResolvedValueOnce(errorResponse(status));
    await expect(getSavedSample()).rejects.toBeInstanceOf(ApiError);
    expect(mockFetch.mock.calls).toEqual([["http://localhost:8000/demo-fallback/case-002"]]);
  });

  it.each(["invalid JSON", "offline"])("rejects %s without fallback", async (failure) => {
    if (failure === "offline") mockFetch.mockRejectedValueOnce(new TypeError("offline"));
    else mockFetch.mockResolvedValueOnce({ ok: true, json: () => Promise.reject(new SyntaxError("invalid JSON")) });
    await expect(getSavedSample()).rejects.toThrow();
    expect(mockFetch.mock.calls).toEqual([["http://localhost:8000/demo-fallback/case-002"]]);
  });
});

describe("getRun", () => {
  it("fetches /runs/{runId}", async () => {
    const data = { run_id: "r1", case_id: "case-001", status: "approval_requested" };
    mockFetch.mockResolvedValueOnce(okResponse(data));

    const result = await getRun("r1");
    expect(result).toEqual(data);
    expect(mockFetch).toHaveBeenCalledWith("http://localhost:8000/runs/r1");
  });

  it("throws on missing run", async () => {
    mockFetch.mockResolvedValueOnce(errorResponse(404));
    await expect(getRun("missing")).rejects.toThrow("GET /runs/missing failed: 404");
  });

  it("forwards an abort signal", async () => {
    const controller = new AbortController();
    mockFetch.mockResolvedValueOnce(okResponse({ run_id: "r1" }));

    await getRun("r1", controller.signal);

    expect(mockFetch).toHaveBeenCalledWith("http://localhost:8000/runs/r1", {
      signal: controller.signal,
    });
  });
});

describe("postRun", () => {
  it("posts to /runs with case_id", async () => {
    const runData = { run_id: "run-1", case_id: "case-001", status: "approval_requested" };
    mockFetch.mockResolvedValueOnce(okResponse(runData));

    const result = await postRun("case-001");
    expect(result).toEqual(runData);
    expect(mockFetch).toHaveBeenCalledWith("http://localhost:8000/runs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ case_id: "case-001" }),
    });
  });

  it("throws on non-ok response", async () => {
    mockFetch.mockResolvedValueOnce(errorResponse(422, { detail: "pipeline failed" }));
    await expect(postRun("case-001")).rejects.toThrow(
      "POST /runs failed: 422 (pipeline failed)"
    );
  });
});

describe("postApprove", () => {
  it("posts to /runs/{runId}/approve with draft_text and approved_by", async () => {
    const data = { run_id: "r1", status: "approved" };
    mockFetch.mockResolvedValueOnce(okResponse(data));

    const result = await postApprove(
      "r1",
      "edited text",
      "reviewer-1",
      "approval-key-1"
    );
    expect(result).toEqual(data);
    expect(mockFetch).toHaveBeenCalledWith("http://localhost:8000/runs/r1/approve", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": "approval-key-1",
      },
      body: JSON.stringify({ draft_text: "edited text", approved_by: "reviewer-1" }),
    });
  });

  it("sends null draft_text and approved_by when omitted", async () => {
    mockFetch.mockResolvedValueOnce(okResponse({ status: "approved" }));
    await postApprove("r1", undefined, undefined, "approval-key-2");
    const call = mockFetch.mock.calls[0];
    expect(JSON.parse(call[1].body)).toEqual({ draft_text: null, approved_by: null });
  });

  it("throws on 409", async () => {
    mockFetch.mockResolvedValueOnce(
      errorResponse(409, { detail: "Run already approved" })
    );
    await expect(
      postApprove("r1", undefined, undefined, "approval-key-3")
    ).rejects.toThrow(
      "POST /runs/r1/approve failed: 409 (Run already approved)"
    );
  });

  it("rejects a call without an idempotency key before fetch", async () => {
    await expect(postApprove("r1", "text", "reviewer-1")).rejects.toThrow(
      "Approval requires an idempotency key"
    );
    expect(mockFetch).not.toHaveBeenCalled();
  });
});

describe("getReplay", () => {
  it("fetches /runs/{runId}/replay", async () => {
    const data = { run_id: "r1", is_replay_response: true };
    mockFetch.mockResolvedValueOnce(okResponse(data));

    const result = await getReplay("r1");
    expect(result).toEqual(data);
    expect(mockFetch).toHaveBeenCalledWith("http://localhost:8000/runs/r1/replay");
  });

  it("throws on 404", async () => {
    mockFetch.mockResolvedValueOnce(errorResponse(404));
    await expect(getReplay("missing")).rejects.toThrow(
      "GET /runs/missing/replay failed: 404"
    );
  });
});

describe("error edge cases", () => {
  it("propagates network failure when fetch throws", async () => {
    mockFetch.mockRejectedValueOnce(new TypeError("Failed to fetch"));

    let error: unknown;
    try {
      await getCases();
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(TypeError);
    expect((error as TypeError).message).toBe("Failed to fetch");
  });

  it("handles non-JSON error response gracefully", async () => {
    mockFetch.mockResolvedValueOnce({
      ok: false,
      status: 502,
      json: () => Promise.reject(new SyntaxError("Unexpected token <")),
    });

    let error: unknown;
    try {
      await getCases();
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(ApiError);
    const apiError = error as ApiError;
    expect(apiError.status).toBe(502);
    expect(apiError.detail).toBeNull();
    expect(apiError.message).toBe("GET /cases failed: 502");
  });

  it("returns null detail when error body has no detail/error/message fields", async () => {
    mockFetch.mockResolvedValueOnce(
      errorResponse(500, { unexpected_field: "something" })
    );

    let error: unknown;
    try {
      await getRun("r1");
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(ApiError);
    const apiError = error as ApiError;
    expect(apiError.status).toBe(500);
    expect(apiError.detail).toBeNull();
  });
});

describe("bundled public previews", () => {
  const fixtures = [
    ["case-001", payerMock, payerFixture],
    ["case-003", escalatedMock, escalatedFixture],
  ] as const;

  it.each(fixtures)("projects exactly the approved %s fields and citations", async (id, raw, fixture) => {
    const mock: RunStatus = JSON.parse(raw);
    const facts = mock.facts!;
    const findings = mock.findings!;
    const refs = (values: EvidenceRef[]) => values.map(({ doc_id, quote }) => ({ doc_id, quote }));
    const expected = {
      case_id: mock.case_id, facility_id: mock.facility_id, status: mock.status,
      documents: mock.documents.map(({ doc_id, type, text }) => ({ doc_id, type, text })),
      retrieved_policy_sections: mock.retrieved_policy_sections,
      facts: {
        payer: facts.payer, service_requested: facts.service_requested, denial_reason: facts.denial_reason,
        required_documents: facts.required_documents, confidence: facts.confidence, evidence_refs: refs(facts.evidence_refs),
      },
      findings: {
        missing_items: findings.missing_items, conflicts: findings.conflicts, appeal_basis: findings.appeal_basis,
        should_escalate: findings.should_escalate, evidence_refs: refs(findings.evidence_refs),
      },
      ...(id === "case-003" ? { recommendation: mock.recommendation } : {}),
    };
    expect(JSON.parse(fixture)).toEqual(expected);
    const sample = await getPublicPreview(id);
    expect(sample).toEqual(expected);
    for (const ref of [...sample.facts.evidence_refs, ...sample.findings.evidence_refs]) {
      expect(ref.quote.trim()).not.toBe("");
      expect(sample.documents.find(doc => doc.doc_id === ref.doc_id)?.text).toContain(ref.quote);
    }
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it.each(fixtures)("%s consumes its mocked ?raw fixture without fetching", async (id, _raw, fixture) => {
    const copy = JSON.parse(fixture);
    const payer = `Mock fixture control for ${id}`;
    expect(copy.facts.payer).not.toBe(payer);
    copy.facts.payer = payer;
    const path = id === "case-001" ? "./case-001.preview.json?raw" : "./case-003.preview.json?raw";
    vi.resetModules();
    vi.doMock(path, () => ({ default: JSON.stringify(copy) }));
    try {
      const api = await import("./api");
      const sample = await api.getPublicPreview(id);
      expect(sample.case_id).toBe(id);
      expect(sample.facts.payer).toBe(payer);
      expect(mockFetch).not.toHaveBeenCalled();
    } finally {
      vi.doUnmock(path);
      vi.resetModules();
    }
  });

  it("rejects an unknown ID without deriving a URL", async () => {
    // @ts-expect-error Exercise the runtime boundary with an invalid case ID.
    await expect(getPublicPreview("../runs/example")).rejects.toThrow();
    expect(mockFetch).not.toHaveBeenCalled();
  });
});

describe("reviewed public citations", () => {
  const denial = "Conflicting denial reasons require compliance review before appeal.";
  const cases = [
    ["case-001", 2, [
      ["auth-request", "Physician order dated 04/08/2026 attached."],
      ["notes", "Physician order signed and attached."],
    ]],
    ["case-002", 3, [
      ["denial-letter", "Authorization denied due to insufficient supporting documentation."],
      ["notes", "No signed physician order on file as of submission date."],
      ["notes", "Progress notes last updated 02/10/2026, outside 30-day window."],
    ]],
    ["case-003", 3, [
      ["denial-letter", denial], ["denial-letter", denial],
      ["notes", "No functional assessment completed since 02/01/2026."],
    ]],
  ] as const;

  it.each(cases)("returns the exact %s citations from the named documents", async (id, count, expected) => {
    if (id === "case-002") mockFetch.mockResolvedValueOnce(okResponse(savedSample));
    const sample = await getPublicPreview(id);
    const refs = [...sample.facts.evidence_refs, ...sample.findings.evidence_refs];
    expect(refs).toHaveLength(count);
    expect(refs.map(ref => [ref.doc_id, ref.quote])).toEqual(expected);
    for (const [docId, quote] of expected) {
      expect(sample.documents.find(doc => doc.doc_id === docId)?.text).toContain(quote);
    }
    expect(mockFetch.mock.calls).toEqual(id === "case-002" ? [["http://localhost:8000/demo-fallback/case-002"]] : []);
  });
});

describe("corrupt bundled previews", () => {
  type Copy = {
    case_id: string;
    recommendation?: unknown;
    documents: RunStatus["documents"];
    facts: { evidence_refs: Partial<EvidenceRef>[] };
    findings: { evidence_refs: Partial<EvidenceRef>[] };
  };
  const mutations: ["case-001" | "case-003", string, (copy: Copy) => void][] = [
    ["case-001", "mismatched ID", c => { c.case_id = "case-003"; }],
    ["case-001", "unexpected recommendation", c => { c.recommendation = savedSample.recommendation; }],
    ["case-001", "unexpected null recommendation", c => { c.recommendation = null; }],
    ["case-003", "non-null recommendation", c => { c.recommendation = savedSample.recommendation; }],
    ["case-001", "blank quote", c => { c.findings.evidence_refs[0].quote = "  "; }],
    ["case-001", "shorter verbatim substring", c => { c.facts.evidence_refs[0].quote = "Physician order dated 04/08/2026"; }],
    ["case-003", "cited quote absent from notes", c => { c.documents.find(d => d.doc_id === "notes")!.text = "No assessment date supplied."; }],
    ["case-003", "missing referenced document", c => { c.documents = c.documents.filter(d => d.doc_id !== "notes"); }],
    ["case-001", "missing ID on reference", c => { delete c.facts.evidence_refs[0].doc_id; }],
    ["case-003", "unknown document ID", c => { c.findings.evidence_refs[1].doc_id = "other-notes"; }],
    ["case-001", "wrong existing document", c => { c.facts.evidence_refs[0].doc_id = "notes"; }],
    ["case-003", "foreign reference and matching foreign text", c => {
      const foreign = savedSample.facts.evidence_refs[0];
      c.facts.evidence_refs[0] = { ...foreign };
      c.documents.find(d => d.doc_id === foreign.doc_id)!.text += " " + foreign.quote;
    }],
    ["case-001", "omitted citation", c => { c.findings.evidence_refs.pop(); }],
    ["case-003", "extra citation", c => { c.facts.evidence_refs.push(c.facts.evidence_refs[0]); }],
  ];

  it.each(mutations)("%s rejects %s before any fetch", async (id, _reason, mutate) => {
    const payer = id === "case-001";
    const copy: Copy = JSON.parse(payer ? payerFixture : escalatedFixture);
    mutate(copy);
    const path = payer ? "./case-001.preview.json?raw" : "./case-003.preview.json?raw";
    vi.resetModules();
    vi.doMock(path, () => ({ default: JSON.stringify(copy) }));
    try {
      const api = await import("./api");
      await expect(api.getPublicPreview(id)).rejects.toThrow("The sample could not be displayed.");
      expect(mockFetch).not.toHaveBeenCalled();
    } finally {
      vi.doUnmock(path);
      vi.resetModules();
    }
  });
});

// @ts-expect-error -- Node built-in in the Vitest runtime; no @types/node by design
import { createHash, webcrypto } from "node:crypto";
// @ts-expect-error -- Node built-in in the Vitest runtime; no @types/node by design
import { TextEncoder } from "node:util";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import payer from "./case-001.preview.json?raw";
import escalation from "./case-003.preview.json?raw";
import originalPayer from "../../data/cases/case-001/mock_run.json?raw";
import originalEscalation from "../../data/cases/case-003/mock_run.json?raw";
import saved from "../../data/cases/case-002/saved_demo_run.json?raw";
import { getPublicPreview, type PublicSample, type SampleCaseId } from "./api";
import { canonicalContext, resolveChallenge, verifyChallenge } from "./evidence-challenges";

const pins = [
  [688, "6eb1c17d896a255772fa55d15f351a59c49cfca84a4e7d86334fccc990acc696"],
  [891, "8e19ff8d54d0f932ac097b402d7c1f2dd2204e06fb5ea06b584ccfe543ed8a09"],
  [740, "568a55a55ac84383c6223435375bff3e97282725e447e9a825a15b6db85575fa"],
] as const;
const answers = ["Not established", "Contradicted", "Supported"];
beforeEach(() => {
  vi.stubGlobal("crypto", webcrypto);
  vi.stubGlobal("TextEncoder", TextEncoder);
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => JSON.parse(saved) })));
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

function bytes(value: string): Uint8Array {
  return new TextEncoder().encode(value);
}
function compareBytes(a: Uint8Array, b: Uint8Array): number {
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  return a.length - b.length;
}
function hexBytes(hex: string) {
  return Uint8Array.from({ length: hex.length / 2 }, (_, index) => Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16));
}

// Independent serializer: unsigned byte comparison and literal array projection;
// it neither imports the production pins nor calls its canonicalizer.
function oracle(value: PublicSample) {
  const documents = value.documents.map(doc => [doc.doc_id, doc.type, doc.text])
    .sort((a, b) => compareBytes(bytes(a[0]), bytes(b[0])));
  const policies = [...value.retrieved_policy_sections]
    .sort((a, b) => compareBytes(bytes(a), bytes(b)));
  return bytes(JSON.stringify([value.case_id, value.facility_id, documents, policies]));
}

describe("reviewed context identity", () => {
  it.each([0, 1, 2])("accepts original, public and reordered case %i with independent pins", async index => {
    const id = ("case-00" + (index + 1)) as SampleCaseId;
    const original = JSON.parse([originalPayer, saved, originalEscalation][index]);
    const current = await getPublicPreview(id);
    for (const value of [original, current]) {
      const expected = oracle(value);
      expect(expected.length).toBe(pins[index][0]);
      expect(createHash("sha256").update(expected).digest("hex")).toBe(pins[index][1]);
      expect(bytes(canonicalContext(value))).toEqual(expected);
    }
    for (const value of [current, { ...current, documents: [...current.documents].reverse(),
      retrieved_policy_sections: [...current.retrieved_policy_sections].reverse() }]) {
      const verified = await verifyChallenge(value, id);
      expect(verified).not.toBeNull();
      expect(resolveChallenge(value, verified)?.exercise.answer).toBe(answers[index]);
    }
  });

  it("uses unsigned UTF-8 ordering and preserves Unicode, escaping and whitespace", () => {
    const value = { case_id: "x", facility_id: "f", documents: [
      { doc_id: "😀", type: "t", text: "e\u0301\t\"\\" },
      { doc_id: "\ue000", type: "t", text: "é\r\n" },
    ], retrieved_policy_sections: ["x ", "x"] };
    const encoded = bytes(canonicalContext(value));
    expect(encoded.length).toBe(68);
    expect(createHash("sha256").update(encoded).digest("hex")).toBe("0cf643514d0fa95010fd88c1e2c9b42e2e1608e820eb2b695bda8f2c6ad5b7c9");
    expect(canonicalContext(value)).toBe('["x","f",[["\ue000","t","é\\r\\n"],["😀","t","é\\t\\"\\\\"]],["x","x "]]');
  });

  it.each(["existing", "fourth"])("refuses a service date added in an %s document with original anchor intact", async location => {
    const value = JSON.parse(payer);
    const sentence = "Service date for the requested visits: 04/15/2026.";
    if (location === "existing") value.documents[1].text += " " + sentence;
    else value.documents.push({ doc_id: "service-date", type: "clinical_notes", text: sentence });
    expect(value.documents[1].text).toContain("Physician order dated 04/08/2026 attached.");
    expect(value.facts.evidence_refs[0]).toEqual({ doc_id: "auth-request", quote: "Physician order dated 04/08/2026 attached." });
    expect(await verifyChallenge(value, "case-001")).toBeNull();
  });

  const mutations: [string, (value: ReturnType<typeof JSON.parse>) => void][] = [
    ["wrong case", v => { v.case_id = "case-002"; }],
    ["wrong facility", v => { v.facility_id = "facility-b"; }],
    ["missing document", v => { v.documents.pop(); }],
    ["fourth document", v => { v.documents.push({ doc_id: "extra", type: "clinical_notes", text: "Additional context." }); }],
    ["duplicate document", v => { v.documents.push({ ...v.documents[0] }); }],
    ["swapped identities", v => { [v.documents[0].doc_id, v.documents[1].doc_id] = [v.documents[1].doc_id, v.documents[0].doc_id]; }],
    ["wrong type", v => { v.documents[1].type = "clinical_notes"; }],
    ["changed source", v => { v.documents[0].text += " New context."; }],
    ["changed policy", v => { v.retrieved_policy_sections[0] += " Except this case."; }],
    ["missing policy", v => { v.retrieved_policy_sections.pop(); }],
    ["added policy", v => { v.retrieved_policy_sections.push("Another policy."); }],
    ["duplicate policy", v => { v.retrieved_policy_sections.push(v.retrieved_policy_sections[0]); }],
    ["wrong reference", v => { v.facts.evidence_refs[0].doc_id = "notes"; }],
    ["changed reference", v => { v.facts.evidence_refs[0].quote += " "; }],
    ["missing reference", v => { v.facts.evidence_refs = []; }],
    ["duplicate reference", v => { v.facts.evidence_refs.push({ ...v.facts.evidence_refs[0] }); }],
    ["wrong evidence group", v => { v.findings.evidence_refs = v.facts.evidence_refs; v.facts.evidence_refs = []; }],
    ["non-string text", v => { v.documents[0].text = 7; }],
    ["unpaired document surrogate", v => { v.documents[0].text += "\ud800"; }],
    ["unpaired ID surrogate", v => { v.documents[0].doc_id = "\udfff"; }],
    ["unpaired policy surrogate", v => { v.retrieved_policy_sections[0] += "\udfff"; }],
    ["unpaired reference surrogate", v => { v.facts.evidence_refs[0].quote += "\udfff"; }],
    ["missing required item", v => { v.facts.required_documents.pop(); }],
    ["duplicate required item", v => { v.facts.required_documents.push(v.facts.required_documents[0]); }],
    ["new conflict", v => { v.findings.conflicts.push("New conflict"); }],
    ["changed escalation", v => { v.findings.should_escalate = true; }],
    ["approved state", v => { v.status = "approved"; }],
    ["unexpected draft", v => { v.recommendation = { draft_text: "A draft" }; }],
  ];
  it.each(mutations)("refuses %s rather than offering Not established", async (_name, mutate) => {
    const value = JSON.parse(payer);
    mutate(value);
    expect(await verifyChallenge(value, "case-001")).toBeNull();
  });

  it.each(["document", "facts", "findings"])("rejects the fictional within sentence in trusted %s material", async where => {
    const value = JSON.parse(saved);
    const candidate = "Progress notes last updated 02/10/2026, within 30-day window.";
    if (where === "document") value.documents[0].text += candidate;
    else value[where].evidence_refs.push({ doc_id: "notes", quote: candidate });
    expect(await verifyChallenge(value, "case-002")).toBeNull();
  });

  it("allows the case003 quotation once in each designated group, but rejects a draft or duplicate", async () => {
    const value = JSON.parse(escalation);
    expect(await verifyChallenge(value, "case-003")).not.toBeNull();
    value.recommendation = { draft_text: "Appeal now" };
    expect(await verifyChallenge(value, "case-003")).toBeNull();
    value.recommendation = null;
    value.facts.evidence_refs.push({ ...value.facts.evidence_refs[0] });
    expect(await verifyChallenge(value, "case-003")).toBeNull();
  });

  it("ignores presentation/run metadata but rejects an identity copy and postverification mutations", async () => {
    const value = JSON.parse(payer);
    value.run_id = "irrelevant"; value.timestamp = "irrelevant"; value.facts.confidence = 0.4;
    const verified = await verifyChallenge(value, "case-001");
    expect(resolveChallenge(value, verified)).not.toBeNull();
    expect(resolveChallenge(structuredClone(value), verified)).toBeNull();
    value.documents[0].text += " Changed.";
    expect(resolveChallenge(value, verified)).toBeNull();
  });

  it.each(["crypto", "encoder", "rejection", "mismatch"])("fails unavailable on %s", async failure => {
    if (failure === "crypto") vi.stubGlobal("crypto", undefined);
    if (failure === "encoder") vi.stubGlobal("TextEncoder", undefined);
    if (failure === "rejection") vi.spyOn(webcrypto.subtle, "digest").mockRejectedValueOnce(new Error("denied"));
    if (failure === "mismatch") vi.spyOn(webcrypto.subtle, "digest").mockResolvedValueOnce(new ArrayBuffer(32));
    expect(await verifyChallenge(JSON.parse(payer), "case-001")).toBeNull();
  });

  it("rejects context or state changed while a digest is pending", async () => {
    const value = JSON.parse(payer);
    let finish!: (bytes: ArrayBuffer) => void;
    vi.spyOn(webcrypto.subtle, "digest").mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const pending = verifyChallenge(value, "case-001");
    value.findings.should_escalate = true;
    const bytes = hexBytes(pins[0][1]).buffer;
    finish(bytes);
    expect(await pending).toBeNull();
  });
});

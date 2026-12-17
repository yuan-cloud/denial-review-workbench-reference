// Expectations here are derived from the original case documents and the
// facility policy, not from the application's answer table. The application's
// answers, quotations and explanations are then compared with them.
// @ts-expect-error -- Node built-in in the Vitest runtime; no @types/node by design
import { webcrypto } from "node:crypto";
// @ts-expect-error -- Node built-in in the Vitest runtime; no @types/node by design
import { TextEncoder } from "node:util";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import letter1 from "../../data/cases/case-001/denial-letter.md?raw";
import request1 from "../../data/cases/case-001/auth-request.md?raw";
import notes1 from "../../data/cases/case-001/notes.md?raw";
import letter2 from "../../data/cases/case-002/denial-letter.md?raw";
import request2 from "../../data/cases/case-002/auth-request.md?raw";
import notes2 from "../../data/cases/case-002/notes.md?raw";
import letter3 from "../../data/cases/case-003/denial-letter.md?raw";
import request3 from "../../data/cases/case-003/auth-request.md?raw";
import notes3 from "../../data/cases/case-003/notes.md?raw";
import policyFile from "../../data/policies/facility-a.md?raw";
import sample1 from "./case-001.preview.json?raw";
import sample2 from "../../data/cases/case-002/saved_demo_run.json?raw";
import sample3 from "./case-003.preview.json?raw";
import type { PublicSample, SampleCaseId } from "./api";
import { alteredQuote, resolveChallenge, verifyChallenge } from "./evidence-challenges";

type Verdict = "Supported" | "Contradicted" | "Not established";
type Packet = Record<"denial-letter" | "auth-request" | "notes", string>;

const oneLine = (text: string) => text.split(/\s+/).filter(Boolean).join(" ");
const packets: Record<SampleCaseId, Packet> = {
  "case-001": { "denial-letter": oneLine(letter1), "auth-request": oneLine(request1), notes: oneLine(notes1) },
  "case-002": { "denial-letter": oneLine(letter2), "auth-request": oneLine(request2), notes: oneLine(notes2) },
  "case-003": { "denial-letter": oneLine(letter3), "auth-request": oneLine(request3), notes: oneLine(notes3) },
};
const policy = oneLine(policyFile.replace(/^- /gm, ""));
const samples: Record<SampleCaseId, string> = { "case-001": sample1, "case-002": sample2, "case-003": sample3 };
const cases = ["case-001", "case-002", "case-003"] as const;
// The same explicit mapping the backend pipeline uses for file names.
const documentType = { "denial-letter": "denial_letter", "auth-request": "auth_request", notes: "clinical_notes" } as const;
const documentTitle = { "denial-letter": "Denial Letter", "auth-request": "Authorization Request", notes: "Clinical Notes" } as const;
const DATE = /\b(\d{2})\/(\d{2})\/(\d{4})\b/;
const day = (match: RegExpExecArray) => Date.UTC(Number(match[3]), Number(match[1]) - 1, Number(match[2])) / 86_400_000;

// Case 001 claim: the physician order is within 30 days of the requested service.
// An interval needs both ends. The order date and a service date must each be stated.
function orderWithinWindow(packet: Packet): Verdict {
  const text = Object.values(packet).join(" ");
  const order = new RegExp("Physician order dated " + DATE.source).exec(text);
  const service = new RegExp("(?:service date|date of service|scheduled)[^.]*?" + DATE.source, "i").exec(text);
  if (!order || !service) return "Not established";
  const gap = day(service) - day(order);
  return gap >= 0 && gap <= 30 ? "Supported" : "Contradicted";
}
// Case 002 claim: the progress notes meet the 30-day window. The notes say which side they fall on.
function notesWithinWindow(packet: Packet): Verdict {
  if (/Progress notes[^.]*\boutside 30-day window\./.test(packet.notes)) return "Contradicted";
  if (/Progress notes[^.]*\bwithin 30-day window\./.test(packet.notes)) return "Supported";
  return "Not established";
}
// Case 003 claim: compliance review is required before an appeal. The letter and the policy must both say so.
function complianceReviewRequired(packet: Packet): Verdict {
  const letter = /Conflicting denial reasons require compliance review before appeal\./.test(packet["denial-letter"]);
  const rule = policy.includes("Conflicting denial reasons: escalate to compliance review before acting");
  if (letter && rule) return "Supported";
  return /no compliance review (?:is )?required/i.test(packet["denial-letter"]) ? "Contradicted" : "Not established";
}
const derive: Record<SampleCaseId, (packet: Packet) => Verdict> = {
  "case-001": orderWithinWindow, "case-002": notesWithinWindow, "case-003": complianceReviewRequired,
};
const derived: Record<SampleCaseId, Verdict> = {
  "case-001": "Not established", "case-002": "Contradicted", "case-003": "Supported",
};

const originalCrypto = globalThis.crypto;
const originalEncoder = globalThis.TextEncoder;
beforeEach(() => {
  vi.stubGlobal("crypto", webcrypto);
  vi.stubGlobal("TextEncoder", TextEncoder);
});
afterEach(() => {
  vi.stubGlobal("crypto", originalCrypto);
  vi.stubGlobal("TextEncoder", originalEncoder);
});
async function exerciseFor(id: SampleCaseId, sample: PublicSample = JSON.parse(samples[id])) {
  return resolveChallenge(sample, await verifyChallenge(sample, id))?.exercise ?? null;
}

describe("judgments derived from the original documents", () => {
  it.each(cases)("%s: the rule applied to the source gives the expected verdict", id => {
    expect(derive[id](packets[id])).toBe(derived[id]);
  });

  it.each(cases)("%s: the application's recorded judgment equals the source-derived verdict", async id => {
    const exercise = await exerciseFor(id);
    expect(exercise).not.toBeNull();
    expect(exercise!.answer).toBe(derive[id](packets[id]));
  });

  it("case-001: a stated service date would change the verdict, and the application then offers no judgment", async () => {
    const inside = { ...packets["case-001"], "auth-request": packets["case-001"]["auth-request"] + " Service date for the requested visits: 04/15/2026." };
    const late = { ...packets["case-001"], "auth-request": packets["case-001"]["auth-request"] + " Service date for the requested visits: 06/15/2026." };
    expect(orderWithinWindow(inside)).toBe("Supported");
    expect(orderWithinWindow(late)).toBe("Contradicted");
    for (const packet of [inside, late]) {
      const sample = JSON.parse(sample1);
      sample.documents.find((doc: { doc_id: string }) => doc.doc_id === "auth-request").text = packet["auth-request"];
      expect(await exerciseFor("case-001", sample)).toBeNull();
    }
  });

  it("case-002: the altered sentence would reverse the verdict, and differs from the source by one word", async () => {
    const authentic = "Progress notes last updated 02/10/2026, outside 30-day window.";
    expect(packets["case-002"].notes).toContain(authentic);
    for (const id of cases) for (const text of Object.values(packets[id])) expect(text).not.toContain(alteredQuote);
    const pairs = authentic.split(" ").map((word, index) => [word, alteredQuote.split(" ")[index]]);
    expect(alteredQuote.split(" ")).toHaveLength(authentic.split(" ").length);
    expect(pairs.filter(([a, b]) => a !== b)).toEqual([["outside", "within"]]);
    const altered = { ...packets["case-002"], notes: packets["case-002"].notes.replace(authentic, alteredQuote) };
    expect(notesWithinWindow(altered)).toBe("Supported");
    const sample = JSON.parse(sample2);
    sample.documents.find((doc: { doc_id: string }) => doc.doc_id === "notes").text = altered.notes;
    expect(await exerciseFor("case-002", sample)).toBeNull();
  });

  it("case-003: without the letter's sentence the verdict is no longer supported, and no judgment is offered", async () => {
    const sentence = " Conflicting denial reasons require compliance review before appeal.";
    const silent = { ...packets["case-003"], "denial-letter": packets["case-003"]["denial-letter"].replace(sentence, "") };
    expect(silent["denial-letter"]).not.toBe(packets["case-003"]["denial-letter"]);
    expect(complianceReviewRequired(silent)).toBe("Not established");
    const sample = JSON.parse(sample3);
    sample.documents.find((doc: { doc_id: string }) => doc.doc_id === "denial-letter").text = silent["denial-letter"];
    expect(await exerciseFor("case-003", sample)).toBeNull();
  });
});

describe("what the preview shows is what the documents say", () => {
  it.each(cases)("%s: displayed documents are the original files with line breaks joined", id => {
    const sample = JSON.parse(samples[id]);
    expect(sample.documents.map((doc: { doc_id: string }) => doc.doc_id).sort()).toEqual(Object.keys(packets[id]).sort());
    for (const doc of sample.documents as { doc_id: keyof Packet; type: string; text: string }[]) {
      expect(doc.type).toBe(documentType[doc.doc_id]);
      expect(doc.text).toBe(packets[id][doc.doc_id]);
    }
  });

  it.each(cases)("%s: every citation quotes its document word for word, once", id => {
    const sample = JSON.parse(samples[id]);
    const refs = [...sample.facts.evidence_refs, ...sample.findings.evidence_refs] as { doc_id: keyof Packet; quote: string }[];
    expect(refs.length).toBeGreaterThan(0);
    for (const ref of refs) expect(packets[id][ref.doc_id].split(ref.quote)).toHaveLength(2);
  });

  it.each(cases)("%s: policy excerpts and the exercise policy are taken from the facility policy", async id => {
    const sample = JSON.parse(samples[id]);
    const exercise = await exerciseFor(id);
    for (const excerpt of [...sample.retrieved_policy_sections, exercise!.policy] as string[]) {
      const parts = excerpt.split(/: |\. |\.$/).filter(Boolean);
      expect(parts.length).toBeGreaterThan(0);
      for (const part of parts) expect(policy).toContain(part);
    }
  });

  it.each(cases)("%s: the exercise quotes, names and explains its source accurately", async id => {
    const exercise = (await exerciseFor(id))!;
    const docId = exercise.docId as keyof Packet;
    expect(packets[id][docId].split(exercise.quote)).toHaveLength(2);
    expect(exercise.docType).toBe(documentType[docId]);
    expect(exercise.source).toBe(documentTitle[docId]);
    const everything = Object.values(packets[id]).join(" ");
    // Anything the explanation puts in quotation marks, and any date it gives, is in the packet.
    for (const [, quoted] of exercise.explanation.matchAll(/“([^”]+)”/g)) expect(everything).toContain(quoted);
    for (const [date] of exercise.explanation.matchAll(new RegExp(DATE.source, "g"))) expect(everything).toContain(date);
    expect(exercise.explanation).not.toMatch(/\b(?:definitely|proves|clinically (?:true|correct))\b/i);
    // Authored reader-facing text uses typographic quotation marks and apostrophes throughout.
    expect(exercise.claim + exercise.explanation).not.toMatch(/['"]/);
  });

  it("case-001: the explanation accounts for the payer letter and keeps the two approvals apart", async () => {
    const exercise = (await exerciseFor("case-001"))!;
    const packet = packets["case-001"];
    const payerSentence = "All required documentation received and verified.";
    // What the sources establish: a reported order date, a letter with no date at all, and no service date anywhere.
    expect(packet["auth-request"]).toContain("Physician order dated 04/08/2026 attached.");
    expect(packet["denial-letter"]).toBe("Authorization approved. " + payerSentence);
    expect(DATE.test(packet["denial-letter"])).toBe(false);
    expect(Object.values(packet).join(" ")).not.toMatch(/service date|date of service|scheduled/i);
    // What the explanation therefore has to say.
    expect(exercise.explanation).toContain(
      "The authorization request reports a physician order dated 04/08/2026. The packet does not include the order, and the requested service date is absent.",
    );
    expect(exercise.explanation).toContain(`The payer authorization letter says “${payerSentence}”`);
    expect(exercise.explanation).toContain("It does not mention the physician order, a service date or the 30-day window, so it does not establish this interval either.");
    expect(exercise.explanation).toContain("Payer authorization and pending human workbench approval are separate.");
    expect(exercise.explanation.indexOf("payer authorization letter")).toBeLessThan(exercise.explanation.indexOf("are separate"));
  });

  it("case-002: the notes contradict the claim outright, and nothing in the packet lets the interval be recomputed", async () => {
    const exercise = (await exerciseFor("case-002"))!;
    const packet = packets["case-002"];
    const everything = Object.values(packet).join(" ");
    // What the sources establish: the notes say which side of the window they fall on, that is the
    // only date in the packet, and the policy counts the window from a service date nobody states.
    expect(packet.notes).toContain("Progress notes last updated 02/10/2026, outside 30-day window.");
    expect(everything.match(new RegExp(DATE.source, "g"))).toEqual(["02/10/2026"]);
    expect(everything).not.toMatch(/service date|date of service|scheduled/i);
    expect(policy).toContain("Progress notes within 30 days of service");
    // What the explanation therefore has to say, in this order: the record's own statement,
    // the missing reference date, and what the judgment does and does not rest on.
    const statement = exercise.explanation.indexOf("The clinical notes state that their last update, 02/10/2026, is outside the 30-day window");
    const absent = exercise.explanation.indexOf("no service date");
    const limit = exercise.explanation.indexOf("the interval cannot be recomputed");
    const basis = exercise.explanation.search(/rests on what the fictional record says, not on an independent calculation/);
    expect(statement).toBe(0);
    expect(absent).toBeGreaterThan(statement);
    expect(limit).toBeGreaterThan(absent);
    expect(basis).toBeGreaterThan(limit);
    // It never claims the interval was measured.
    expect(exercise.explanation).not.toMatch(/\b\d+ days (?:before|after|late|early|apart)\b|\bwas (?:re)?calculated\b/i);
  });

  it("case-003: the explanation reports what the letter and the policy say and does not rule on whether the reasons conflict", async () => {
    const exercise = (await exerciseFor("case-003"))!;
    const letter = packets["case-003"]["denial-letter"];
    // What the sources establish: two stated reasons, the letter's own requirement, and a matching policy rule.
    expect(letter).toContain("two stated reasons: service not medically necessary, and documentation incomplete.");
    expect(letter).toContain("Conflicting denial reasons require compliance review before appeal.");
    expect(policy).toContain("Conflicting denial reasons: escalate to compliance review before acting");
    // The requirement is attributed to those two records ...
    expect(exercise.explanation.indexOf("The denial letter states that conflicting denial reasons require compliance review before appeal")).toBe(0);
    expect(exercise.explanation).toContain("this sample’s policy has a matching rule");
    // ... and whether the reasons are truly incompatible is left open, as the last thing said.
    const open = "Whether the two stated reasons are logically incompatible is a separate question, and it is not judged here.";
    expect(exercise.explanation.endsWith(" " + open)).toBe(true);
    // Apart from that sentence, nothing asserts that the reasons are incompatible.
    expect(exercise.explanation.slice(0, -open.length))
      .not.toMatch(/\b(?:reasons|they) (?:are|were) (?:logically |inherently )?(?:incompatible|contradictory|in conflict)\b/i);
  });

  it("names a payer and a service only as far as the documents do", () => {
    const stated = cases.map(id => {
      const { facts } = JSON.parse(samples[id]);
      const text = Object.values(packets[id]).join(" ").toLowerCase();
      expect(packets[id]["auth-request"].toLowerCase()).toContain(facts.service_requested.toLowerCase());
      return text.includes(facts.payer.toLowerCase());
    });
    // Only case 002's authorization request names its payer.
    expect(stated).toEqual([false, true, false]);
    expect(packets["case-002"]["auth-request"]).toContain("Payer: Example Health Plan.");
  });
});

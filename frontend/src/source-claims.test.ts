// Source-to-claim oracle for the sentences the public preview states on its own behalf.
// Every expectation is read from the original case documents, not from the application's answers.
import { describe, expect, it } from "vitest";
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
import meta1 from "../../data/cases/case-001/meta.json?raw";
import meta2 from "../../data/cases/case-002/meta.json?raw";
import meta3 from "../../data/cases/case-003/meta.json?raw";
import preview1 from "./case-001.preview.json?raw";
import preview3 from "./case-003.preview.json?raw";
import {
  AUTHORIZATION_QUOTE, authorizationCase001, claims, reportedAttachmentLines, reportsAttachment,
  type AttributedClaim, type ClaimSource,
} from "./source-claims";

const oneLine = (text: string) => text.split(/\s+/).filter(Boolean).join(" ");
type Packet = Record<ClaimSource, string>;
const packets: Record<string, Packet> = {
  "case-001": { "denial-letter": oneLine(letter1), "auth-request": oneLine(request1), notes: oneLine(notes1) },
  "case-002": { "denial-letter": oneLine(letter2), "auth-request": oneLine(request2), notes: oneLine(notes2) },
  "case-003": { "denial-letter": oneLine(letter3), "auth-request": oneLine(request3), notes: oneLine(notes3) },
};
const caseOf: Record<string, string> = {
  queueCase002: "case-002", queueCase003: "case-003", stageCase003: "case-003", criterionCase003: "case-003",
};

// A claim is attributed to a document only if each of its anchors occurs in that document.
function unsupported(claim: AttributedClaim, packet: Packet): string[] {
  return claim.support.flatMap(({ source, anchors }) => anchors.filter(anchor => !packet[source].includes(anchor)).map(anchor => `${source}: ${anchor}`));
}

describe("every preview claim is supported by the document it names", () => {
  for (const [name, claim] of Object.entries(claims)) {
    it(`${name}: each anchor occurs in the named document of ${caseOf[name]}`, () => {
      expect(claim.support.length).toBeGreaterThan(0);
      for (const { anchors } of claim.support) expect(anchors.length).toBeGreaterThan(0);
      expect(unsupported(claim, packets[caseOf[name]])).toEqual([]);
    });
  }

  it("case 001 authorization status is read from the payer letter and its quote is verbatim there", () => {
    expect(authorizationCase001.support).toEqual([{ source: "denial-letter", anchors: [AUTHORIZATION_QUOTE] }]);
    expect(unsupported(authorizationCase001, packets["case-001"])).toEqual([]);
    // The auth request does not say the payer authorized anything.
    expect(packets["case-001"]["auth-request"]).not.toMatch(/authoriz|approved/i);
  });

  it("negative: a claim that names the wrong document is rejected", () => {
    // Case 002's missing and stale documentation is stated by the notes, not by the letter.
    const misattributed: AttributedClaim = { text: "x", support: [{ source: "denial-letter", anchors: ["No signed physician order on file", "outside 30-day window"] }] };
    expect(unsupported(misattributed, packets["case-002"])).toEqual([
      "denial-letter: No signed physician order on file", "denial-letter: outside 30-day window",
    ]);
    // Case 003's 60-day criterion is stated by the notes; the letter and request do not state it.
    for (const source of ["denial-letter", "auth-request"] as const) {
      expect(unsupported({ text: "x", support: [{ source, anchors: ["within 60 days"] }] }, packets["case-003"])).toHaveLength(1);
    }
  });

  it("negative: an altered anchor is rejected", () => {
    for (const [name, claim] of Object.entries(claims)) {
      const altered: AttributedClaim = { text: claim.text, support: claim.support.map(s => ({ source: s.source, anchors: s.anchors.map(a => a + " (altered)") })) };
      expect(unsupported(altered, packets[caseOf[name]]).length, name).toBe(claim.support.flatMap(s => s.anchors).length);
    }
  });
});

describe("what the public text may not assert", () => {
  const texts = Object.values(claims).map(c => c.text);

  it("never makes the denial letter the source of the notes' statements, or the payer the source of the notes' criterion", () => {
    expect(claims.queueCase002.text).toContain("The clinical notes say");
    expect(claims.queueCase002.text).not.toMatch(/^The denial letter (?:cites|says|states) (?:a )?missing/);
    expect(claims.criterionCase003.text).toMatch(/attribute to the payer/);
    expect(claims.criterionCase003.text).toMatch(/No payer document in the packet states that criterion/);
    // The case-003 packet has no payer document that states a 60-day criterion.
    for (const source of ["denial-letter", "auth-request"] as const) expect(packets["case-003"][source]).not.toMatch(/60 days|60-day/);
    expect(packets["case-003"].notes).toMatch(/Payer criteria requires assessment within 60 days/);
  });

  it("case 003 stage: the packet has an approval request and a 'Claim denied' letter and says nothing that settles which stage this is", () => {
    expect(packets["case-003"]["auth-request"]).toMatch(/Requesting approval for home nursing visits/);
    expect(packets["case-003"]["denial-letter"]).toMatch(/Claim denied/);
    // Nothing in the packet states a service date or that the visits took place.
    const all = Object.values(packets["case-003"]).join(" ");
    expect(all).not.toMatch(/\b\d{1,2}\/\d{1,2}\/\d{4}\b.*\b(provided|delivered|rendered|completed visits)/i);
    expect(claims.stageCase003.text).toMatch(/does not establish whether this is an authorization decision or a claim decision/);
  });

  it("states no number, date or payer name of its own", () => {
    for (const text of texts) {
      expect(text).not.toMatch(/\d{2}\/\d{2}\/\d{4}/);
      expect(text).not.toMatch(/\d+%/);
    }
    expect(claims.queueCase002.text).toContain("30 days");
    expect(packets["case-002"]["denial-letter"]).toContain("within 30 days");
  });

  it("cites no regulation or policy that no packet document states", () => {
    for (const text of texts) expect(text).not.toMatch(/CFR|ERISA|CMS|HIPAA|medical necessity criteria|standard of care/i);
    expect(oneLine(policyFile)).toMatch(/[Cc]onflicting denial reasons/);
  });
});

describe("recorded meta.json summaries and the preview fixtures agree with the sources", () => {
  const summaries = [["case-001", meta1], ["case-002", meta2], ["case-003", meta3]] as const;
  it.each(summaries)("%s summary does not call the packet complete or all documentation present", (_id, raw) => {
    const { summary } = JSON.parse(raw) as { summary: string };
    expect(summary).not.toMatch(/all (?:required )?documentation present|happy-path/i);
  });
  it("case 002 summary keeps its backend-tested phrase and attributes each statement", () => {
    const { summary } = JSON.parse(meta2) as { summary: string };
    expect(summary).toContain("physician order");
    expect(summary).toContain("The denial letter requires");
    expect(summary).toContain("The clinical notes say");
    expect(summary).not.toMatch(/^Denial cites/);
  });
  it("case 003 summary attributes the word 'conflicting' to the letter", () => {
    const { summary } = JSON.parse(meta3) as { summary: string };
    expect(summary).toContain("directs conflicting cases to compliance review. The saved findings flag this case for escalation.");
    expect(summary).not.toMatch(/issues conflict/);
  });
  it("case 001: the payer-letter citation is derived by the page, verbatim in the letter, and not added to the recorded citations", () => {
    const value = JSON.parse(preview1);
    const recorded = [...value.facts.evidence_refs, ...value.findings.evidence_refs] as { doc_id: string; quote: string }[];
    expect(recorded.some(ref => ref.quote === AUTHORIZATION_QUOTE)).toBe(false);
    expect(recorded.map(ref => ref.doc_id)).toEqual(["auth-request", "notes"]);
    expect(packets["case-001"]["denial-letter"]).toContain(AUTHORIZATION_QUOTE);
  });
  it("case 003 preview keeps its reviewed citation set (documents and citations unchanged)", () => {
    const value = JSON.parse(preview3);
    expect(value.facts.evidence_refs).toHaveLength(1);
    expect(value.findings.evidence_refs).toHaveLength(2);
  });
});

describe("reported attachments", () => {
  it("are found in exactly the three case-001 lines and nowhere else in the packets", () => {
    expect(reportedAttachmentLines(request1)).toEqual(["Physician order dated 04/08/2026 attached.", "Progress notes from 04/07/2026 included."]);
    expect(reportedAttachmentLines(notes1)).toEqual(["Physician order signed and attached."]);
    expect(reportedAttachmentLines(letter1)).toEqual([]);
    for (const text of [letter2, request2, notes2, letter3, request3, notes3]) expect(reportedAttachmentLines(text)).toEqual([]);
  });
  it("match whole words only and are case-insensitive", () => {
    for (const yes of ["Order attached.", "Notes ENCLOSED here", "included"]) expect(reportsAttachment(yes), yes).toBe(true);
    for (const no of ["The unattached form", "Disincluded", "Preattached", "", "No attachment is part of this packet."]) expect(reportsAttachment(no), no).toBe(false);
  });
  it("metamorphic: line order, CRLF and surrounding whitespace do not change which lines are reported", () => {
    const lines = reportedAttachmentLines(request1);
    expect(reportedAttachmentLines(request1.split("\n").reverse().join("\n")).sort()).toEqual([...lines].sort());
    expect(reportedAttachmentLines(request1.replace(/\n/g, "\r\n"))).toEqual(lines);
    expect(reportedAttachmentLines("  \n" + request1 + "\n\n  ")).toEqual(lines);
  });
});

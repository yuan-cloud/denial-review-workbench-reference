import { render, screen } from "@testing-library/react";
import { describe, it, expect } from "vitest";
import DocumentPanel from "./DocumentPanel";
import type { CaseDocument } from "../types";

const sampleDocs: CaseDocument[] = [
  { doc_id: "denial-letter", type: "denial_letter", text: "Your request for physical therapy has been denied." },
  { doc_id: "auth-request", type: "auth_request", text: "Authorization request for PT services." },
];

describe("DocumentPanel", () => {
  it("renders human-readable document titles", () => {
    render(
      <DocumentPanel
        documents={sampleDocs}
        retrievedPolicySections={[]}
        facilityId="facility-a"
        activeQuote={null}
      />
    );
    expect(screen.getByRole("heading", { name: "Denial Letter" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Authorization Request" })).toBeInTheDocument();
  });

  it("renders document text", () => {
    render(
      <DocumentPanel
        documents={sampleDocs}
        retrievedPolicySections={[]}
        facilityId="facility-a"
        activeQuote={null}
      />
    );
    expect(screen.getByText(/physical therapy has been denied/)).toBeInTheDocument();
  });

  it("surfaces policy metadata in the panel header", () => {
    render(
      <DocumentPanel
        documents={sampleDocs}
        retrievedPolicySections={["Section A: Coverage rules"]}
        facilityId="facility-a"
        activeQuote={null}
      />
    );
    expect(screen.getByText("Facility A")).toBeInTheDocument();
    expect(screen.getByText("1 policy excerpt")).toBeInTheDocument();
  });

  it("highlights active quote in matching document", () => {
    render(
      <DocumentPanel
        documents={sampleDocs}
        retrievedPolicySections={[]}
        facilityId="facility-a"
        activeQuote={{ doc_id: "denial-letter", quote: "physical therapy" }}
      />
    );
    expect(screen.getByText(/Evidence focus: Denial Letter/)).toBeInTheDocument();
    expect(screen.getByText(/referenced text is highlighted/i)).toBeInTheDocument();
    // Operator pages keep this notice in the primary tone; only the public preview shows it as neutral text.
    const notice = screen.getByText(/Evidence focus: Denial Letter/).parentElement!;
    expect(notice.style.color).not.toBe("");
    expect(notice.style.color).not.toContain("--drw-neutral-text");
    const mark = document.querySelector("mark");
    expect(mark).not.toBeNull();
    expect(mark!.textContent).toBe("physical therapy");
  });

  it("falls back to case-insensitive evidence matching", () => {
    render(
      <DocumentPanel
        documents={sampleDocs}
        retrievedPolicySections={[]}
        facilityId="facility-a"
        activeQuote={{ doc_id: "denial-letter", quote: "PHYSICAL THERAPY" }}
      />
    );
    const mark = document.querySelector("mark");
    expect(mark).not.toBeNull();
    expect(mark!.textContent).toBe("physical therapy");
  });

  it("shows a non-destructive warning when the quote is not found", () => {
    render(
      <DocumentPanel
        documents={sampleDocs}
        retrievedPolicySections={[]}
        facilityId="facility-a"
        activeQuote={{ doc_id: "denial-letter", quote: "nonexistent text" }}
      />
    );
    expect(screen.getByText(/could not be matched exactly/i)).toBeInTheDocument();
    expect(
      screen.getByText("Your request for physical therapy has been denied.")
    ).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("quoted text was not found verbatim");
    expect(document.querySelector("mark")).toBeNull();
  });

  it("renders policy sections", () => {
    render(
      <DocumentPanel
        documents={sampleDocs}
        retrievedPolicySections={["Section A: Coverage rules", "Section B: Appeals"]}
        facilityId="facility-a"
        activeQuote={null}
      />
    );
    expect(screen.getByText("Policy Excerpts")).toBeInTheDocument();
    expect(screen.getByText("Policy excerpt 1")).toBeInTheDocument();
    expect(screen.getByText("Section A: Coverage rules")).toBeInTheDocument();
    expect(screen.getByText("Section B: Appeals")).toBeInTheDocument();
  });

  it("hides policy sections when empty", () => {
    render(
      <DocumentPanel
        documents={sampleDocs}
        retrievedPolicySections={[]}
        facilityId="facility-a"
        activeQuote={null}
      />
    );
    expect(screen.queryByText("Policy Excerpts")).not.toBeInTheDocument();
  });
});

describe("sample evidence feedback", () => {
  it.each([true, false])("warns for unknown sources in sample=%s", (sample) => {
    render(<DocumentPanel sample={sample} documents={sampleDocs} retrievedPolicySections={[]}
      facilityId="facility-a" activeQuote={{ doc_id: "unknown", quote: "physical therapy" }} />);
    expect(screen.getByRole("status")).toHaveTextContent(sample ? "Cited source not in this sample" : "Cited source not in this case");
    expect(document.querySelector("mark")).toBeNull();
    if (sample) expect(screen.getByRole("status")).toHaveFocus();
  });

  it("warns for an unmatched quote separately from an unknown source", () => {
    render(<DocumentPanel sample documents={sampleDocs} retrievedPolicySections={[]}
      facilityId="facility-a" activeQuote={{ doc_id: "denial-letter", quote: "absent quote" }} />);
    expect(screen.getByRole("status")).toHaveTextContent("Quote not found in sample source; inspect manually");
    expect(screen.queryByText("Cited source not in this sample")).not.toBeInTheDocument();
    expect(document.querySelector("mark")).toBeNull();
    expect(screen.getByRole("region", { name: "Denial Letter" })).toHaveFocus();
  });

  it.each(["", " ", "\n\t"])("never highlights or reports success for blank sample quote %j", (quote) => {
    render(<DocumentPanel sample documents={sampleDocs} retrievedPolicySections={[]}
      facilityId="facility-a" activeQuote={{ doc_id: "denial-letter", quote }} />);
    expect(screen.getByRole("status")).toHaveTextContent("Quote not found in sample source; inspect manually");
    expect(screen.queryByText("Quote located in sample source text")).not.toBeInTheDocument();
    expect(document.querySelector("mark")).toBeNull();
  });

  it("rejects case-only differences in a public quote", () => {
    render(<DocumentPanel sample documents={sampleDocs} retrievedPolicySections={[]}
      facilityId="facility-a" activeQuote={{ doc_id: "denial-letter", quote: "PHYSICAL THERAPY" }} />);
    expect(screen.getByRole("status")).toHaveTextContent("Quote not found in sample source");
    expect(document.querySelector("mark")).toBeNull();
  });

  it("announces and focuses a located sample quote", () => {
    render(<DocumentPanel sample documents={sampleDocs} retrievedPolicySections={[]}
      facilityId="facility-a" activeQuote={{ doc_id: "denial-letter", quote: "physical therapy" }} />);
    expect(screen.getByRole("status")).toHaveTextContent("Quote located in sample source text");
    expect(screen.getByRole("region", { name: "Denial Letter" })).toHaveFocus();
    expect(document.querySelector("mark")).toHaveTextContent("physical therapy");
  });
});

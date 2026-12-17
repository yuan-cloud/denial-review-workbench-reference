import { REPORTED_ATTACHMENT_NOTE, reportsAttachment } from "../source-claims";

interface Props {
  label: string;
  quote: string;
  onActivate: (origin: HTMLButtonElement) => void;
  /** Id of the element this citation belongs to, such as a requirement cell. */
  describedBy?: string;
}

// The one public citation control. The label is the title of the document
// region the citation opens, so facts and gap-analysis citations read alike.
export default function SampleCitation({ label, quote, onActivate, describedBy }: Props) {
  // The note sits beside the control, outside its accessible name, so every citation keeps one name format.
  return (
    <>
      <button type="button" className="sample-citation" aria-describedby={describedBy} onClick={event => onActivate(event.currentTarget)}>
        <span className="sample-source-label">{label}</span>{" "}
        <span className="sample-citation-quote">&ldquo;{quote}&rdquo;</span>
      </button>
      {reportsAttachment(quote) && <span className="sample-citation-note">{REPORTED_ATTACHMENT_NOTE}</span>}
    </>
  );
}

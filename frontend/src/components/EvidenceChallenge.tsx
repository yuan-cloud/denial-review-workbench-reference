import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { alteredQuote, judgments, type Judgment, type ResolvedChallenge } from "../evidence-challenges";

interface Props {
  id?: string;
  challenge: ResolvedChallenge | null;
  pending: boolean;
  canRespond: () => boolean;
  onInspect: (origin: HTMLButtonElement) => void;
  onClose: () => void;
  onRetry: () => void;
}

// Each judgment is defined against the supplied packet, never against the world.
const judgmentKey = <>
  <p><strong>Supported:</strong> the packet says so.</p>
  <p><strong>Contradicted:</strong> the packet says otherwise.</p>
  <p><strong>Not established:</strong> the packet does not say enough.</p>
</>;

const authenticityChoices = ["Matches", "Does not match"] as const;
type Authenticity = typeof authenticityChoices[number];

// One native single-choice group. Selection changes no box size: the radio
// mark and a ring drawn inside the border carry the state.
function ChoiceGroup<T extends string>({ legend, options, value, onChoose, disabled = false, guide }: {
  legend: string;
  options: readonly T[];
  value: T | null;
  onChoose: (option: T) => void;
  disabled?: boolean;
  guide?: ReactNode;
}) {
  const name = useId();
  return <fieldset disabled={disabled} aria-describedby={guide ? `${name}-guide` : undefined}><legend>{legend}</legend>
    {guide && <div id={`${name}-guide`} className="challenge-key">{guide}</div>}
    <div className="challenge-choices">{options.map(option =>
      <label key={option} className={value === option ? "challenge-choice is-selected" : "challenge-choice"}>
        <input type="radio" name={name} value={option} checked={value === option} onChange={() => onChoose(option)} />
        <span>{option}</span>
      </label>)}</div>
  </fieldset>;
}

export default function EvidenceChallenge({ id, challenge, pending, canRespond, onInspect, onClose, onRetry }: Props) {
  const [answer, setAnswer] = useState<Judgment | null>(null);
  const [revealed, setRevealed] = useState(false);
  const title = useRef<HTMLHeadingElement>(null);
  const [authenticity, setAuthenticity] = useState<Authenticity | null>(null);
  const caseId = challenge?.exercise.caseId;
  useEffect(() => { setAnswer(null); setRevealed(false); setAuthenticity(null); }, [caseId, pending]);
  const exercise = challenge?.exercise;
  const matches = exercise !== undefined && answer === exercise.answer;
  return <section id={id} className="evidence-challenge" aria-labelledby="challenge-title">
    <div className="challenge-heading">
      <h2 id="challenge-title" ref={title} tabIndex={-1}>Evidence challenge</h2>
      <button type="button" onClick={onClose}>Close challenge</button>
    </div>
    <p>Compare an authored claim with this fictional packet. A quotation shows what a record says. What a record says is evidence, not proof that it is true.</p>
    {!exercise ? <>
      <p role="status" aria-live="polite">{pending ? "Checking sample context…" : "Challenge unavailable: the current sample could not be verified. No judgment is offered."}</p>
      <ChoiceGroup legend="Judge the claim" options={judgments} value={null} onChoose={() => undefined} disabled />
      <div className="challenge-actions">
        <button type="button" disabled>Inspect authentic source</button>
        {!pending && <button type="button" onClick={() => {
          // Retry is removed while verification runs; focus stays inside the challenge.
          title.current?.focus();
          onRetry();
        }}>Retry verification</button>}
      </div>
    </> : <>
      {/* What to read, then what to decide: side by side where there is room. */}
      <div className="challenge-body">
        <div className="challenge-materials">
          <h3>Claim</h3>
          <p className="challenge-claim">{exercise.claim}</p>
          <h3>Recorded source: {exercise.source}</h3>
          <blockquote>{exercise.quote}</blockquote>
          <button type="button" onClick={event => onInspect(event.currentTarget)}>Inspect authentic source</button>
          <h3>Sample policy</h3>
          <p>{exercise.policy}</p>
        </div>
        <div className="challenge-judgment">
          <ChoiceGroup legend="Judge the claim" options={judgments} value={answer} guide={judgmentKey}
            onChoose={option => { if (canRespond()) setAnswer(option); }} />
          <div className="challenge-feedback" role="status" aria-live="polite" aria-atomic="true">
            {answer && <>
              <p><strong>Your answer: {answer}.</strong>{" "}{matches
                ? "This matches the recorded judgment."
                : revealed ? `The recorded judgment is ${exercise.answer}.` : "This differs from the recorded judgment."}</p>
              {matches || revealed
                ? <><p>{exercise.explanation}</p><p>You can change your answer.</p></>
                : <p>Compare the claim with the recorded source and the sample policy, then change your answer or show the recorded judgment.</p>}
            </>}
          </div>
          {answer && !matches && <button type="button" className="challenge-reveal"
            onClick={() => { if (canRespond()) setRevealed(value => !value); }}>
            {revealed ? "Hide recorded judgment" : "Show recorded judgment"}</button>}
        </div>
      </div>
      {caseId === "case-002" && <section className="challenge-ungraded" aria-labelledby="authenticity-title">
        <h3 id="authenticity-title">Altered quotation: ungraded</h3>
        <div className="challenge-body">
          <div className="challenge-materials">
            <p>This candidate sentence is fictional and deliberately altered. It is not source evidence.</p>
            <blockquote className="altered-quotation">{alteredQuote}</blockquote>
          </div>
          <div className="challenge-judgment">
            <ChoiceGroup legend="Does the candidate match the authentic source?" options={authenticityChoices} value={authenticity}
              onChoose={option => { if (canRespond()) setAuthenticity(option); }} />
            <div className="challenge-feedback" role="status" aria-live="polite" aria-atomic="true">
              {authenticity && <p><strong>You chose: {authenticity}.</strong>{" "}Ungraded: the authentic source says “outside”, while the candidate says “within”. No score is assigned. Inspect the authentic wording before trusting a quotation.</p>}
              {authenticity && <p>A quotation that matches its source is faithful to the wording. That alone does not make the statement true.</p>}
            </div>
            <button type="button" onClick={event => onInspect(event.currentTarget)}>Inspect original wording</button>
          </div>
        </div>
      </section>}
    </>}
  </section>;
}

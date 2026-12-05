import { useEffect, useState } from "react";
import { alteredQuote, judgments, type Judgment, type ResolvedChallenge } from "../evidence-challenges";

interface Props {
  challenge: ResolvedChallenge | null;
  pending: boolean;
  canRespond: () => boolean;
  onInspect: (origin: HTMLButtonElement) => void;
  onClose: () => void;
  onRetry: () => void;
}

export default function EvidenceChallenge({ challenge, pending, canRespond, onInspect, onClose, onRetry }: Props) {
  const [answer, setAnswer] = useState<Judgment | null>(null);
  const [authenticity, setAuthenticity] = useState<string | null>(null);
  const caseId = challenge?.exercise.caseId;
  useEffect(() => { setAnswer(null); setAuthenticity(null); }, [caseId, pending]);
  const exercise = challenge?.exercise;
  return <section className="evidence-challenge" aria-labelledby="challenge-title">
    <div className="challenge-heading">
      <h2 id="challenge-title">Evidence challenge</h2>
      <button type="button" onClick={onClose}>Close challenge</button>
    </div>
    <p>Compare an authored claim with this fictional packet. Quotes locate text; they do not prove clinical truth.</p>
    {!exercise ? <>
      <p role="status" aria-live="polite">{pending ? "Checking sample context…" : "Challenge unavailable: the current sample could not be verified. No judgment is offered."}</p>
      <fieldset disabled><legend>Judge the claim</legend>
        <div className="challenge-choices">{judgments.map(label => <button key={label} type="button">{label}</button>)}</div>
      </fieldset>
      <button type="button" disabled>Inspect authentic source</button>
      {!pending && <button type="button" onClick={onRetry}>Retry verification</button>}
    </> : <>
      <h3>Claim</h3>
      <p className="challenge-claim">{exercise.claim}</p>
      <h3>Recorded source: {exercise.source}</h3>
      <blockquote>{exercise.quote}</blockquote>
      <button type="button" onClick={event => onInspect(event.currentTarget)}>Inspect authentic source</button>
      <h3>Sample policy</h3>
      <p>{exercise.policy}</p>
      <fieldset><legend>Judge the claim</legend>
        <div className="challenge-choices">{judgments.map(label => <button key={label} type="button"
          aria-pressed={answer === label} onClick={() => { if (canRespond()) setAnswer(label); }}>{label}</button>)}</div>
      </fieldset>
      <div className="challenge-feedback" role="status" aria-live="polite" aria-atomic="true">
        {answer && <><strong>{answer === exercise.answer ? "Correct." : "Reconsider."} {exercise.answer}.</strong>
          <p>{exercise.explanation}</p><p>You can revise your answer.</p></>}
      </div>
      {caseId === "case-002" && <section aria-labelledby="authenticity-title">
        <h3 id="authenticity-title">Altered quotation: ungraded</h3>
        <p>This candidate sentence is fictional and deliberately altered. It is not source evidence.</p>
        <blockquote className="altered-quotation">{alteredQuote}</blockquote>
        <fieldset><legend>Does the candidate match the authentic source?</legend>
          <div className="challenge-choices">{["Matches", "Does not match"].map(label => <button key={label} type="button"
            aria-pressed={authenticity === label} onClick={() => { if (canRespond()) setAuthenticity(label); }}>{label}</button>)}</div>
        </fieldset>
        <div className="challenge-feedback" role="status" aria-live="polite" aria-atomic="true">
          {authenticity && <p>Ungraded: the authentic source says “outside”, while the candidate says “within”. No score is assigned. Inspect the authentic wording before trusting a quotation.</p>}
        </div>
        <button type="button" onClick={event => onInspect(event.currentTarget)}>Inspect original wording</button>
      </section>}
    </>}
  </section>;
}

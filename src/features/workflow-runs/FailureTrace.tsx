import { CodeExcerptView } from "./CodeExcerptView";
import { hiddenStepsNote, shownTraceSteps } from "./traceSteps";
import type { CodeExcerpt, TraceStep } from "./types";

/**
 * How a finding's problem comes about: its trace drawn as a path through the
 * code, one step per line, ending at the step where it goes wrong. Steps that
 * point at lines the reviewed code doesn't have are left out, and the note
 * names them by their numbers in the whole trace.
 */
export function FailureTrace({ trace, excerptAt }: {
  trace: TraceStep[];
  excerptAt: (step: TraceStep) => CodeExcerpt | undefined;
}) {
  // Until its excerpt arrives, a step is shown.
  const { shown, hiddenNumbers } = shownTraceSteps(trace, (step) => excerptAt(step)?.found !== false);
  const note = hiddenStepsNote(hiddenNumbers, trace.length);

  return (
    <section className="failure-trace" aria-label="How it happens">
      <p className="inspector-label">How it happens</p>
      {shown.length > 0 && (
        <ol>
          {shown.map(({ step, number, failing }) => (
            <li className={failing ? "failing" : ""} key={number}>
              <span className="trace-marker" aria-hidden="true">{failing ? "✕" : number}</span>
              <div className="trace-step">
                <p className="trace-note">{step.note}</p>
                <code className="finding-location">{step.file}:{step.line}</code>
                <CodeExcerptView excerpt={excerptAt(step)} failing={failing} />
              </div>
            </li>
          ))}
        </ol>
      )}
      {note && <p className="application-note">{note}</p>}
    </section>
  );
}

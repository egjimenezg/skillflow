import { useState } from "react";

import { CodeExcerptView } from "./CodeExcerptView";
import { TraceDiagram } from "./TraceDiagram";
import { hiddenStepsNote, shownTraceSteps } from "./traceSteps";
import type { CodeExcerpt, TraceStep } from "./types";
import { RichText } from "../../components/RichText";

/**
 * How a finding's problem comes about: its trace as a diagram, a column per
 * file, then as a path through the code, one step per line, ending at the
 * step where it goes wrong. Clicking a step in the diagram brings up its
 * code. Steps that point at lines the reviewed code doesn't have are left
 * out, and the note names them by their numbers in the whole trace.
 *
 * @param withDiagram - False when a diagram explaining the bug is already
 * shown above, so the trace is only listed.
 */
export function FailureTrace({ trace, excerptAt, withDiagram }: {
  trace: TraceStep[];
  excerptAt: (step: TraceStep) => CodeExcerpt | undefined;
  withDiagram: boolean;
}) {
  // Until its excerpt arrives, a step is shown.
  const { shown, hiddenNumbers } = shownTraceSteps(trace, (step) => excerptAt(step)?.found !== false);
  const note = hiddenStepsNote(hiddenNumbers, trace.length);
  const [highlighted, setHighlighted] = useState<number | null>(null);

  function showStep(number: number) {
    setHighlighted(number);
    document.getElementById(`trace-step-${number}`)?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }

  return (
    <section className="failure-trace" aria-label="How it happens">
      <p className="inspector-label">{withDiagram ? "How it happens" : "Step by step in the code"}</p>
      {withDiagram && shown.length > 1 && <TraceDiagram excerptAt={({ step }) => excerptAt(step)} onShowStep={showStep} steps={shown} />}
      {shown.length > 0 && (
        <ol>
          {shown.map(({ step, number, failing }) => (
            <li className={[failing ? "failing" : "", highlighted === number ? "highlighted" : ""].filter(Boolean).join(" ")} id={`trace-step-${number}`} key={number}>
              <span className="trace-marker" aria-hidden="true">{failing ? "✕" : number}</span>
              <div className="trace-step">
                <p className="trace-note"><RichText text={step.note} /></p>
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

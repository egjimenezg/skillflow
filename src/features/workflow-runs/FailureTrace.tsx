import { useCallback, useState } from "react";

import { CodeExcerptView } from "./CodeExcerptView";
import { FileGraphView } from "./FileGraphView";
import { hiddenStepsNote, shownTraceSteps } from "./traceSteps";
import type { CodeExcerpt, TraceStep } from "./types";
import { RichText } from "../../components/RichText";

/**
 * How a finding's problem comes about: the files its trace goes through and
 * how the bug moves between them, when there are several, then the path
 * through the code, one step per line, ending at the step where it goes
 * wrong. Clicking a step in a file's box brings up its code. Steps that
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
  const [highlighted, setHighlighted] = useState<number | null>(null);

  const showStep = useCallback((number: number) => {
    setHighlighted(number);
    document.getElementById(`trace-step-${number}`)?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, []);

  return (
    <>
    <FileGraphView onShowStep={showStep} steps={shown} />
    <section className="failure-trace" aria-label="Step by step in the code">
      <p className="inspector-label">Step by step in the code</p>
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
    </>
  );
}

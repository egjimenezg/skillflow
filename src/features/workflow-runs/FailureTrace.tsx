import { CodeExcerptView } from "./CodeExcerptView";
import type { CodeExcerpt, TraceStep } from "./types";

/**
 * How a finding's problem comes about: its trace drawn as a path through the
 * code, one step per line, ending at the step where it goes wrong. Steps that
 * point at lines their file doesn't have are left out and counted.
 */
export function FailureTrace({ trace, excerptAt }: {
  trace: TraceStep[];
  excerptAt: (step: TraceStep) => CodeExcerpt | undefined;
}) {
  // Until its excerpt arrives, a step is shown.
  const shown = trace.filter((step) => excerptAt(step)?.found !== false);
  const hidden = trace.length - shown.length;

  return (
    <section className="failure-trace" aria-label="How it happens">
      <p className="inspector-label">How it happens</p>
      <ol>
        {shown.map((step, index) => {
          const last = index === shown.length - 1;
          const excerpt = excerptAt(step);
          return (
            <li className={last ? "failing" : ""} key={`${step.file}:${step.line}:${index}`}>
              <span className="trace-marker" aria-hidden="true">{last ? "✕" : index + 1}</span>
              <div className="trace-step">
                <p className="trace-note">{step.note}</p>
                <code className="finding-location">{step.file}:{step.line}</code>
                {excerpt
                  ? <CodeExcerptView excerpt={excerpt} failing={last} />
                  : <p className="excerpt-unavailable"><span className="spinner dark" />Reading the code…</p>}
              </div>
            </li>
          );
        })}
      </ol>
      {hidden > 0 && (
        <p className="application-note">
          {hidden} more step{hidden === 1 ? "" : "s"} pointed at lines that aren't in the reviewed code, so {hidden === 1 ? "it is" : "they are"} not shown.
        </p>
      )}
    </section>
  );
}

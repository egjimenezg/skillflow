import type { CodeExcerpt } from "./types";

/**
 * A few numbered lines of code with the line a finding or step points at
 * marked. `failing` marks it as the place where things go wrong.
 */
export function CodeExcerptView({ excerpt, failing = false }: { excerpt: CodeExcerpt; failing?: boolean }) {
  if (excerpt.unavailable) return <p className="excerpt-unavailable">{excerpt.unavailable}</p>;
  return (
    <pre className="code-excerpt">
      {excerpt.lines.map((text, index) => {
        const number = excerpt.startLine + index;
        const target = number === excerpt.line;
        return (
          <span className={`code-line ${target ? (failing ? "target failing" : "target") : ""}`} key={number}>
            <span className="line-number">{number}</span>
            <span className="line-text">{text || " "}</span>
          </span>
        );
      })}
    </pre>
  );
}

import { useMemo } from "react";

import { SyntaxTokens } from "../../components/SyntaxTokens";
import { highlightLines, languageOf } from "../../lib/syntax";
import type { CodeExcerpt } from "./types";

/**
 * A few numbered lines of code, coloured by their file's language, with the
 * line a finding or step points at marked. `failing` marks it as the place
 * where things go wrong. Without an excerpt yet, it shows that the code is
 * still being read.
 */
export function CodeExcerptView({ excerpt, failing = false }: { excerpt: CodeExcerpt | undefined; failing?: boolean }) {
  const highlighted = useMemo(() => excerpt && highlightLines(excerpt.lines, languageOf(excerpt.file)), [excerpt]);
  if (!excerpt || !highlighted) return <p className="excerpt-unavailable"><span className="spinner dark" />Reading the code…</p>;
  if (excerpt.unavailable) return <p className="excerpt-unavailable">{excerpt.unavailable}</p>;
  return (
    <pre className="code-excerpt">
      {highlighted.map((tokens, index) => {
        const number = excerpt.startLine + index;
        const target = number === excerpt.line;
        return (
          <span className={`code-line ${target ? (failing ? "target failing" : "target") : ""}`} key={number}>
            <span className="line-number">{number}</span>
            <span className="line-text">{excerpt.lines[index] ? <SyntaxTokens tokens={tokens} /> : " "}</span>
          </span>
        );
      })}
    </pre>
  );
}

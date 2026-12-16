import { useMemo } from "react";

import { SyntaxTokens } from "../../components/SyntaxTokens";
import { highlightLines, languageOf, type Language, type Token } from "../../lib/syntax";

type DiffLine = { kind: "added" | "removed" | "hunk" | "context"; marker: string; tokens: Token[] };

/**
 * Unified diff lines, coloured by whether each was added, removed or kept,
 * and their code by its file's language: the file each part changes comes
 * from its `+++` header, or else from `path`. Each line is coloured on its
 * own, since a diff interleaves two versions of the code.
 * @param path - The file a diff without headers changes, such as a suggested change's.
 */
export function DiffView({ diff, path }: { diff: string; path?: string }) {
  const lines = useMemo(() => diffLines(diff, path), [diff, path]);
  return (
    <pre className="diff-view">
      {lines.map((line, index) => (
        <span className={`diff-line ${line.kind}`} key={index}>{line.marker}<SyntaxTokens tokens={line.tokens} />{"\n"}</span>
      ))}
    </pre>
  );
}

function diffLines(diff: string, path: string | undefined): DiffLine[] {
  let language: Language | null = path ? languageOf(path) : null;
  return diff.split("\n").map((line) => {
    if (line.startsWith("+++ ")) language = languageOf(line.slice(4).replace(/^b\//, "")) ?? language;
    const header = line.startsWith("+++") || line.startsWith("---") || line.startsWith("diff ") || line.startsWith("index ");
    if (header || line.startsWith("@@")) return { kind: line.startsWith("@@") || line.startsWith("diff ") ? "hunk" : "context", marker: "", tokens: [{ text: line, kind: "plain" }] };
    const kind = line.startsWith("+") ? "added" : line.startsWith("-") ? "removed" : "context";
    const marker = /^[+\- ]/.test(line) ? line[0] : "";
    return { kind, marker, tokens: highlightLines([line.slice(marker.length)], language)[0] };
  });
}

/** Unified diff lines, coloured by whether each was added, removed or kept. */
export function DiffView({ diff }: { diff: string }) {
  return (
    <pre className="diff-view">
      {diff.split("\n").map((line, index) => {
        const kind = line.startsWith("+") && !line.startsWith("+++") ? "added"
          : line.startsWith("-") && !line.startsWith("---") ? "removed"
          : line.startsWith("@@") || line.startsWith("diff ") ? "hunk"
          : "context";
        return <span className={`diff-line ${kind}`} key={index}>{line}{"\n"}</span>;
      })}
    </pre>
  );
}

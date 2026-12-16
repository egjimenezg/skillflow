import type { Token } from "../lib/syntax";

/** One line of code as coloured spans (`highlightLines`); plain text isn't wrapped. */
export function SyntaxTokens({ tokens }: { tokens: Token[] }) {
  return (
    <>
      {tokens.map((token, index) => token.kind === "plain"
        ? token.text
        : <span className={`syntax-${token.kind}`} key={index}>{token.text}</span>)}
    </>
  );
}

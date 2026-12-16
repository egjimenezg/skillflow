import { describe, expect, it } from "vitest";

import { highlightLines, languageOf, type Token } from "./syntax";

/** Each line's coloured tokens, as `kind:text`, leaving plain text out. */
const coloured = (lines: Token[][]) => lines.map((line) => line.filter((token) => token.kind !== "plain").map((token) => `${token.kind}:${token.text}`));

describe("languageOf", () => {
  it("tells languages apart by extension and knows none for unknown files", () => {
    expect(["app/form.gts", "src/lib.rs", "stats.py", "README", "notes.txt"].map((path) => languageOf(path)?.name ?? null))
      .toEqual(["script", "rust", "python", null, null]);
  });
});

describe("highlightLines", () => {
  it("colours keywords, calls, types, strings, numbers and comments", () => {
    const lines = highlightLines(['const total = sum(items) / 2; // average', 'return new Report("done");'], languageOf("a.ts"));

    expect(coloured(lines)).toEqual([
      ["keyword:const", "function:sum", "number:2", "comment:// average"],
      ["keyword:return", "keyword:new", "function:Report", 'string:"done"'],
    ]);
  });

  it("follows a comment and a string across lines", () => {
    const lines = highlightLines(['x = """first', 'second""" # done', "/* plain words */"], languageOf("a.py"));

    expect(coloured(lines)).toEqual([['string:"""first'], ['string:second"""', "comment:# done"], []]);
  });

  it("leaves escaped quotes inside a string and names that hold digits alone", () => {
    const lines = highlightLines(['let s = "say \\"hi\\""; let v2 = 3;'], languageOf("a.rs"));

    expect(coloured(lines)).toEqual([["keyword:let", 'string:"say \\"hi\\""', "keyword:let", "number:3"]]);
  });

  it("keeps the lines whole and plain for a language it doesn't know", () => {
    expect(highlightLines(["just text", ""], null)).toEqual([[{ text: "just text", kind: "plain" }], [{ text: "", kind: "plain" }]]);
  });

  it("gives back one token list per line, empty lines included", () => {
    const lines = highlightLines(["a()", "", "b()"], languageOf("a.js"));

    expect(lines.map((line) => line.map((token) => token.text).join(""))).toEqual(["a()", "", "b()"]);
  });
});

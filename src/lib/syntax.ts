/**
 * Syntax colours for the few lines of code Skillflow shows, without a
 * highlighting library. Each language is told apart by its file's extension
 * and described by its comments, strings and keywords; a small tokenizer
 * then marks comments, strings, numbers, keywords, types (PascalCase names)
 * and function calls. It's meant for short excerpts and diffs, not a parser:
 * anything it doesn't recognise stays plain.
 */

export type TokenKind = "plain" | "comment" | "string" | "number" | "keyword" | "type" | "function";

export type Token = { text: string; kind: TokenKind };

export type Language = {
  name: string;
  lineComments: string[];
  blockComments: [open: string, close: string][];
  /** Quotes that start a string, longest first, such as `"""` before `"`. */
  quotes: string[];
  keywords: ReadonlySet<string>;
  /** Keywords match whatever their case, as in SQL. */
  caseInsensitive?: boolean;
};

const words = (text: string) => new Set(text.split(/\s+/).filter(Boolean));

const scriptKeywords = words(`
  abstract as async await break case catch class const constructor continue debugger declare default delete do else
  enum export extends false finally for from function get if implements import in instanceof interface is keyof let
  namespace new null of override private protected public readonly return satisfies set static super switch this
  throw true try type typeof undefined var void while with yield`);

const cLikeKeywords = words(`
  abstract as async await auto bool boolean break byte case catch char class const continue data default defer delegate
  do double else enum extends extern false final finally float for foreach fun func go goto guard if impl implements
  import in init int interface internal is let long map namespace new nil null object open operator out override
  package private protected public range readonly record return sealed select short signed sizeof static string struct
  super switch synchronized this throw throws true try typedef typename union unsigned using val var virtual void
  volatile when where while`);

const rustKeywords = words(`
  as async await break const continue crate dyn else enum extern false fn for if impl in let loop match mod move mut
  pub ref return self Self static struct super trait true type unsafe use where while`);

const goKeywords = words(`
  break case chan const continue default defer else fallthrough false for func go goto if import interface iota map
  nil package range return select struct switch true type var`);

const pythonKeywords = words(`
  and as assert async await break class continue def del elif else except False finally for from global if import in
  is lambda match None nonlocal not or pass raise return self True try while with yield`);

const rubyKeywords = words(`
  alias and begin break case class def defined? do else elsif end ensure false for if in module next nil not or redo
  rescue retry return self super then true undef unless until when while yield`);

const elixirKeywords = words(`
  after alias and case catch cond def defmacro defmodule defp defstruct do else end false fn for if import in nil not
  or quote raise receive require rescue true try unless unquote use when with`);

const phpKeywords = words(`
  abstract array as break case catch class const continue declare default do echo else elseif empty enum extends false
  final finally fn for foreach function global if implements include instanceof interface isset match namespace new
  null private protected public readonly require return static switch this throw trait true try use var while yield`);

const shellKeywords = words(`
  case do done elif else esac export fi for function if in local readonly return select set then until while`);

const sqlKeywords = words(`
  add all alter and as asc begin between by case check column commit constraint create cross default delete desc
  distinct drop else end exists foreign from full group having if in index inner insert into is join key left like
  limit not null offset on or order outer primary references returning right rollback select set table then
  transaction union unique update values view when where with`);

const languages: Record<string, Language> = {
  script: { name: "script", lineComments: ["//"], blockComments: [["/*", "*/"]], quotes: ["`", "\"", "'"], keywords: scriptKeywords },
  cLike: { name: "c-like", lineComments: ["//"], blockComments: [["/*", "*/"]], quotes: ["\"\"\"", "\"", "'"], keywords: cLikeKeywords },
  rust: { name: "rust", lineComments: ["//"], blockComments: [["/*", "*/"]], quotes: ["\""], keywords: rustKeywords },
  go: { name: "go", lineComments: ["//"], blockComments: [["/*", "*/"]], quotes: ["`", "\"", "'"], keywords: goKeywords },
  python: { name: "python", lineComments: ["#"], blockComments: [], quotes: ["\"\"\"", "'''", "\"", "'"], keywords: pythonKeywords },
  ruby: { name: "ruby", lineComments: ["#"], blockComments: [], quotes: ["\"", "'"], keywords: rubyKeywords },
  elixir: { name: "elixir", lineComments: ["#"], blockComments: [], quotes: ["\"\"\"", "\"", "'"], keywords: elixirKeywords },
  php: { name: "php", lineComments: ["//", "#"], blockComments: [["/*", "*/"]], quotes: ["\"", "'"], keywords: phpKeywords },
  shell: { name: "shell", lineComments: ["#"], blockComments: [], quotes: ["\"", "'"], keywords: shellKeywords },
  sql: { name: "sql", lineComments: ["--"], blockComments: [["/*", "*/"]], quotes: ["'", "\""], keywords: sqlKeywords, caseInsensitive: true },
  config: { name: "config", lineComments: ["#"], blockComments: [], quotes: ["\"", "'"], keywords: words("true false null yes no") },
};

const byExtension: Record<string, Language> = {
  ...Object.fromEntries("js jsx mjs cjs ts tsx mts cts gts gjs vue svelte".split(" ").map((extension) => [extension, languages.script])),
  ...Object.fromEntries("java kt kts scala swift c h cc cpp cxx hpp hh cs dart m mm groovy".split(" ").map((extension) => [extension, languages.cLike])),
  rs: languages.rust,
  go: languages.go,
  py: languages.python,
  pyi: languages.python,
  rb: languages.ruby,
  rake: languages.ruby,
  ex: languages.elixir,
  exs: languages.elixir,
  php: languages.php,
  sh: languages.shell,
  bash: languages.shell,
  zsh: languages.shell,
  sql: languages.sql,
  yml: languages.config,
  yaml: languages.config,
  toml: languages.config,
};

/** The language of a file, from its extension; `null` when Skillflow doesn't know it, and its code stays plain. */
export function languageOf(path: string): Language | null {
  const name = path.slice(path.lastIndexOf("/") + 1);
  if (name === "Dockerfile" || name === "Makefile") return languages.shell;
  const dot = name.lastIndexOf(".");
  return dot < 0 ? null : byExtension[name.slice(dot + 1).toLowerCase()] ?? null;
}

const identifier = /[A-Za-z_$][\w$]*[?!]?/y;
const number = /(?:0[xX][\da-fA-F_]+|0[bB][01_]+|\d[\d_]*(?:\.\d[\d_]*)?(?:[eE][+-]?\d+)?)[a-zA-Z]*/y;

/**
 * The lines' tokens, line by line. Comments and strings that run over
 * several lines are followed across them. Without a language, each line is
 * one plain token.
 */
export function highlightLines(lines: string[], language: Language | null): Token[][] {
  if (!language) return lines.map((line) => [{ text: line, kind: "plain" }]);
  const tokens = tokenize(lines.join("\n"), language);
  const result: Token[][] = [[]];
  for (const token of tokens) {
    token.text.split("\n").forEach((piece, index) => {
      if (index > 0) result.push([]);
      if (piece) result[result.length - 1].push({ text: piece, kind: token.kind });
    });
  }
  return result;
}

function tokenize(text: string, language: Language): Token[] {
  const tokens: Token[] = [];
  const push = (piece: string, kind: TokenKind) => {
    const last = tokens[tokens.length - 1];
    if (last && last.kind === kind) last.text += piece;
    else tokens.push({ text: piece, kind });
  };
  let at = 0;
  while (at < text.length) {
    const lineComment = language.lineComments.find((marker) => text.startsWith(marker, at));
    if (lineComment) {
      const end = text.indexOf("\n", at);
      const stop = end < 0 ? text.length : end;
      push(text.slice(at, stop), "comment");
      at = stop;
      continue;
    }
    const block = language.blockComments.find(([open]) => text.startsWith(open, at));
    if (block) {
      const end = text.indexOf(block[1], at + block[0].length);
      const stop = end < 0 ? text.length : end + block[1].length;
      push(text.slice(at, stop), "comment");
      at = stop;
      continue;
    }
    const quote = language.quotes.find((candidate) => text.startsWith(candidate, at));
    if (quote) {
      const stop = endOfString(text, at, quote);
      push(text.slice(at, stop), "string");
      at = stop;
      continue;
    }
    number.lastIndex = at;
    const numeric = number.exec(text);
    if (numeric && !/[\w$]/.test(text[at - 1] ?? "")) {
      push(numeric[0], "number");
      at += numeric[0].length;
      continue;
    }
    identifier.lastIndex = at;
    const name = identifier.exec(text);
    if (name) {
      push(name[0], kindOfName(name[0], text[at + name[0].length], language));
      at += name[0].length;
      continue;
    }
    push(text[at], "plain");
    at += 1;
  }
  return tokens;
}

/** Where a string that opens at `at` ends: after its closing quote, past escaped ones, or at the line's end for a one-line quote. */
function endOfString(text: string, at: number, quote: string) {
  const multiline = quote.length === 3 || quote === "`";
  let index = at + quote.length;
  while (index < text.length) {
    if (text[index] === "\\") {
      index += 2;
      continue;
    }
    if (text.startsWith(quote, index)) return index + quote.length;
    if (text[index] === "\n" && !multiline) return index;
    index += 1;
  }
  return text.length;
}

function kindOfName(name: string, next: string | undefined, language: Language): TokenKind {
  const keyword = language.caseInsensitive ? language.keywords.has(name.toLowerCase()) : language.keywords.has(name);
  if (keyword) return "keyword";
  if (next === "(") return "function";
  if (/^[A-Z][a-z0-9]/.test(name)) return "type";
  return "plain";
}

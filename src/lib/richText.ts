/**
 * Splits a model's prose into plain text and the parts worth setting apart,
 * so a finding reads like a review rather than a wall of text:
 * - `code` in backticks, and `**bold**`, as models usually write them;
 * - code it left bare: file paths (`api/users.py:42`), calls (`average(x)`),
 *   members (`order.total`), and names in snake_case, CONSTANT_CASE,
 *   camelCase or PascalCase (`ZeroDivisionError`).
 *
 * Plain words such as `summary` can't be told apart from prose, which is why
 * the review and double-check prompts ask for backticks.
 */
export type RichTextPart = {
  /** `path` and `code` come from either backticks or detection; `name` and `call` only from detection. */
  kind: "text" | "strong" | "code" | "path" | "call" | "name";
  text: string;
};

const EXTENSIONS = "py|pyi|ts|tsx|js|jsx|mjs|cjs|rs|go|java|kt|kts|rb|php|cs|c|h|cc|cpp|hpp|m|mm|swift|scala|ex|exs|erl|"
  + "clj|dart|lua|r|json|ya?ml|toml|ini|md|sql|sh|bash|zsh|css|scss|sass|less|html|vue|svelte|proto|graphql|gradle|xml|lock";
const IDENTIFIER = "[A-Za-z_$][\\w$]*";

const PATTERN = new RegExp([
  "`(?<code>[^`\\n]+)`",
  "\\*\\*(?<strong>[^*\\n]+)\\*\\*",
  `(?<path>(?<![\\w/.-])(?:[\\w.-]+/)*[\\w-]+\\.(?:${EXTENSIONS})(?::\\d+(?:-\\d+)?)?(?![\\w/]))`,
  `(?<call>(?<![\\w$.])${IDENTIFIER}(?:\\.${IDENTIFIER})*\\([^()\\n]{0,40}\\))`,
  `(?<member>(?<![\\w$.])${IDENTIFIER}(?:\\.${IDENTIFIER})+(?![\\w$]))`,
  "(?<dunder>\\b__[A-Za-z0-9]+(?:_[A-Za-z0-9]+)*__\\b)",
  "(?<snake>\\b_*[A-Za-z][A-Za-z0-9]*(?:_+[A-Za-z0-9]+)+_*\\b)",
  "(?<camel>\\b[a-z][a-z0-9]*[A-Z][A-Za-z0-9]*\\b)",
  "(?<pascal>\\b[A-Z][a-z0-9]+(?:[A-Z][a-z0-9]*)+\\b)",
].join("|"), "g");

/** Words shaped like code that are usually names of products. */
const PROSE_WORDS = new Set([
  "GitHub", "GitLab", "JavaScript", "TypeScript", "PostgreSQL", "MySQL", "YouTube", "LinkedIn", "PowerShell", "OpenAI",
  "DevOps", "WebSocket", "WebSockets", "iOS", "iPadOS", "macOS", "watchOS", "tvOS", "iPhone", "iPad", "eBay",
]);

/** `e.g`, `i.e`, `U.S`: abbreviations, not members, since every part is one letter. */
function isAbbreviation(member: string) {
  return member.split(".").every((part) => part.length === 1);
}

function looksLikePath(code: string) {
  return new RegExp(`^(?:[\\w.-]+/)*[\\w-]+\\.(?:${EXTENSIONS})(?::\\d+(?:-\\d+)?)?$`).test(code);
}

export function richTextParts(text: string): RichTextPart[] {
  const parts: RichTextPart[] = [];
  const add = (kind: RichTextPart["kind"], piece: string) => {
    if (!piece) return;
    const last = parts[parts.length - 1];
    if (kind === "text" && last?.kind === "text") last.text += piece;
    else parts.push({ kind, text: piece });
  };

  let consumed = 0;
  for (const match of text.matchAll(PATTERN)) {
    const groups = match.groups ?? {};
    const found = match[0];
    let part: RichTextPart | null = null;
    if (groups.code) part = { kind: looksLikePath(groups.code) ? "path" : "code", text: groups.code };
    else if (groups.strong) part = { kind: "strong", text: groups.strong };
    else if (groups.path) part = { kind: "path", text: found };
    else if (groups.call) part = { kind: "call", text: found };
    else if (groups.member) part = isAbbreviation(found) ? null : { kind: "name", text: found };
    else if (!PROSE_WORDS.has(found)) part = { kind: "name", text: found };
    if (!part) continue;
    add("text", text.slice(consumed, match.index));
    add(part.kind, part.text);
    consumed = match.index + found.length;
  }
  add("text", text.slice(consumed));
  return parts;
}

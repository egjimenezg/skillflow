/**
 * Placeholder output for the mock runner. Nothing here reads the pull request:
 * findings are picked from a fixed pool, seeded by the step, so the same step
 * shows the same findings each time the UI is exercised.
 */
import type { Finding, RunStep } from "./types";

type FindingTemplate = Omit<Finding, "id" | "nodeId" | "skillName">;

const findingPool: FindingTemplate[] = [
  {
    severity: "important",
    category: "correctness",
    title: "Pagination stops after the first page when the Link header is lowercase",
    explanation: "`next_link` compares the header name case-sensitively. HTTP header names are case-insensitive and some proxies lowercase them, so repositories with more than 100 pull requests silently lose the rest.",
    file: "src-tauri/src/lib.rs",
    line: 88,
    suggestedChange: {
      description: "Read the header through reqwest's case-insensitive map instead of comparing raw names.",
      diff: [
        " fn next_link(response: &Response) -> Option<String> {",
        "-    let header = response.headers().iter().find(|(name, _)| name.as_str() == \"Link\")?.1;",
        "+    let header = response.headers().get(LINK)?;",
        "     let value = header.to_str().ok()?;",
      ].join("\n"),
    },
  },
  {
    severity: "important",
    category: "error-handling",
    title: "A failed repository aborts the whole pull request load",
    explanation: "One repository returning 404 (for example after it was renamed) rejects the command, so none of the other selected repositories show their pull requests.",
    file: "src-tauri/src/lib.rs",
    line: 205,
    suggestedChange: {
      description: "Collect per-repository errors and return them alongside the pull requests that did load.",
      diff: [
        "-            let response = github_get(&client, &url, &token).await?;",
        "+            let response = match github_get(&client, &url, &token).await {",
        "+                Ok(response) => response,",
        "+                Err(message) => { failures.push((repository.clone(), message)); break; }",
        "+            };",
      ].join("\n"),
    },
  },
  {
    severity: "minor",
    category: "performance",
    title: "Repositories are fetched one after another",
    explanation: "Each repository waits for the previous one to finish paginating. With a dozen selected repositories the load takes several seconds longer than it needs to.",
    file: "src-tauri/src/lib.rs",
    line: 196,
    suggestedChange: {
      description: "Fetch repositories concurrently with a small concurrency limit.",
      diff: [
        "-    for repository in repositories {",
        "+    let pages = futures::stream::iter(repositories)",
        "+        .map(|repository| fetch_authored(&client, &token, repository, &author))",
        "+        .buffer_unordered(4);",
      ].join("\n"),
    },
  },
  {
    severity: "minor",
    category: "accessibility",
    title: "Filter tabs are not keyboard navigable as a tab list",
    explanation: "The buttons declare `role=\"tab\"` but arrow keys do not move between them and every tab stays in the tab order, which is not what screen reader users expect from a tab list.",
    file: "src/App.tsx",
    line: 284,
    suggestedChange: null,
  },
  {
    severity: "minor",
    category: "correctness",
    title: "Search treats a PR number query as a substring",
    explanation: "Searching for `12` also matches #120 and #312. Users searching by number usually mean that exact pull request.",
    file: "src/features/pull-requests/filters.ts",
    line: 25,
    suggestedChange: {
      description: "Match `#12` exactly and keep substring matching for titles.",
      diff: [
        "-    || String(pullRequest.number).includes(normalized);",
        "+    || `#${pullRequest.number}` === normalized",
        "+    || String(pullRequest.number) === normalized;",
      ].join("\n"),
    },
  },
  {
    severity: "nit",
    category: "naming",
    title: "`hasLoaded` does not say what was loaded",
    explanation: "App keeps several loading flags; `hasLoadedPullRequests` would make the render conditions read more clearly.",
    file: "src/App.tsx",
    line: 66,
    suggestedChange: {
      description: "Rename the state and its setter.",
      diff: [
        "-  const [hasLoaded, setHasLoaded] = useState(false);",
        "+  const [hasLoadedPullRequests, setHasLoadedPullRequests] = useState(false);",
      ].join("\n"),
    },
  },
  {
    severity: "nit",
    category: "style",
    title: "Duplicated account-store lock error message",
    explanation: "\"The account store is unavailable.\" is repeated in three methods. A helper that locks the map would keep the wording in one place.",
    file: "src-tauri/src/lib.rs",
    line: 31,
    suggestedChange: null,
  },
  {
    severity: "important",
    category: "security",
    title: "Repository names are not validated before building the request URL",
    explanation: "A crafted `owner/repo` value containing `?` or `#` changes the request URL's query or fragment. The webview is trusted today, but the command should not rely on that.",
    file: "src-tauri/src/lib.rs",
    line: 57,
    suggestedChange: {
      description: "Allow only GitHub's repository name characters in each segment.",
      diff: [
        "     let valid_segment = |value: &str| {",
        "+        value.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))",
        "+            && value != \".\" && value != \"..\"",
      ].join("\n"),
    },
  },
];

const transformSummaries = [
  "Extracted 3 helpers and renamed 5 identifiers across 4 files.",
  "Simplified 2 functions and removed 41 lines of dead code.",
  "Split App.tsx render conditions into named variables; 1 file changed.",
  "Applied formatting fixes to 6 files.",
];

/** A small, stable number derived from a string, used to pick mock content. */
function seedFrom(text: string) {
  let hash = 0;
  for (const character of text) hash = (hash * 31 + character.charCodeAt(0)) >>> 0;
  return hash;
}

export function mockFindingsFor(step: RunStep, runId: string): Finding[] {
  const seed = seedFrom(step.skillName + step.nodeId);
  const count = 4 + (seed % 3);
  return Array.from({ length: count }, (_, index) => {
    const template = findingPool[(seed + index * 3) % findingPool.length];
    return { ...template, id: `${runId}:${step.nodeId}:${index}`, nodeId: step.nodeId, skillName: step.skillName };
  });
}

export function mockTransformSummary(step: RunStep) {
  return transformSummaries[seedFrom(step.skillName) % transformSummaries.length];
}

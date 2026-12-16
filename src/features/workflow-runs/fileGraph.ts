import type { ShownTraceStep } from "./traceSteps";

/** A file the bug passes through, with the steps that happen in it, in order. */
export type FileInGraph = {
  /** The file's path, which also identifies it. */
  path: string;
  name: string;
  /** The folder it's in, or "" at the repository's root. */
  folder: string;
  steps: ShownTraceStep[];
  /** Where the trace starts. */
  starts: boolean;
  /** Where it goes wrong. */
  failing: boolean;
};

/** The bug going from one file to another, at these steps (numbered as in the whole trace). */
export type FileLink = { from: string; to: string; steps: number[]; failing: boolean };

export type FileGraph = { files: FileInGraph[]; links: FileLink[] };

/**
 * The files a trace goes through and how the bug moves between them: an
 * arrow each time the next step is in another file, numbered by that step;
 * going the same way again adds its number to the same arrow. Files are in
 * the order the trace first reaches them.
 */
export function fileGraphOf(steps: ShownTraceStep[]): FileGraph {
  const files = new Map<string, FileInGraph>();
  const links = new Map<string, FileLink>();
  steps.forEach((shown, index) => {
    const path = shown.step.file;
    const file = files.get(path) ?? addFile(files, path, index === 0);
    file.steps.push(shown);
    file.failing ||= shown.failing;

    const previous = steps[index - 1]?.step.file;
    if (previous === undefined || previous === path) return;
    const key = `${previous}\n${path}`;
    const link = links.get(key) ?? { from: previous, to: path, steps: [], failing: false };
    link.steps.push(shown.number);
    link.failing ||= shown.failing;
    links.set(key, link);
  });
  return { files: [...files.values()], links: [...links.values()] };
}

function addFile(files: Map<string, FileInGraph>, path: string, starts: boolean) {
  const slash = path.lastIndexOf("/");
  const file: FileInGraph = {
    path,
    name: path.slice(slash + 1),
    folder: slash < 0 ? "" : path.slice(0, slash),
    steps: [],
    starts,
    failing: false,
  };
  files.set(path, file);
  return file;
}

/** What an arrow between two files says: the steps that cross it. */
export function linkLabel(link: FileLink) {
  return link.steps.length === 1 ? `step ${link.steps[0]}` : `steps ${link.steps.join(", ")}`;
}

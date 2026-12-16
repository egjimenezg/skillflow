/** The findings ticked in the list, by id. */
export type FindingSelection = ReadonlySet<string>;

/**
 * The selection after a finding's box is clicked. A plain click toggles that
 * finding. A shift-click gives every finding from `anchor` (the last one
 * clicked) to this one, in the order the list shows them, the state the
 * clicked one takes, the way file lists in macOS work.
 *
 * @param shown - The ids of the findings the list shows, in its order.
 */
export function clickFinding(
  selection: FindingSelection,
  shown: string[],
  id: string,
  { range, anchor }: { range: boolean; anchor: string | null },
): FindingSelection {
  const select = !selection.has(id);
  const from = anchor === null ? -1 : shown.indexOf(anchor);
  const to = shown.indexOf(id);
  const ids = range && from >= 0 && to >= 0
    ? shown.slice(Math.min(from, to), Math.max(from, to) + 1)
    : [id];
  const next = new Set(selection);
  for (const each of ids) {
    if (select) next.add(each);
    else next.delete(each);
  }
  return next;
}

/** Ticks every shown finding, or clears them all when they're all ticked already. */
export function toggleAllShown(selection: FindingSelection, shown: string[]): FindingSelection {
  const next = new Set(selection);
  const allTicked = shown.length > 0 && shown.every((id) => selection.has(id));
  for (const id of shown) {
    if (allTicked) next.delete(id);
    else next.add(id);
  }
  return next;
}

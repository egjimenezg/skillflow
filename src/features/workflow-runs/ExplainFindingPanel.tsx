import { useState } from "react";

import { commandErrorMessage } from "../../lib/tauri/github";

/**
 * Offers to draw the diagram that explains a finding whose review gave none,
 * such as one reported before reviews drew them. Claude Code reads the
 * finding and its code and draws it; the diagram then shows in place of this.
 *
 * @param onExplain - Starts drawing under the given id, and settles once the
 * diagram is kept with the finding.
 * @param blocker - Why it can't be drawn now, if it can't.
 */
export function ExplainFindingPanel({ blocker, onExplain, onCancel }: {
  blocker: string | null;
  onExplain: (explanationId: string) => Promise<void>;
  onCancel: (explanationId: string) => void;
}) {
  const [drawing, setDrawing] = useState<string | null>(null);
  const [error, setError] = useState("");

  async function draw() {
    const explanationId = `explain-${crypto.randomUUID()}`;
    setDrawing(explanationId);
    setError("");
    try {
      await onExplain(explanationId);
    } catch (reason) {
      setError(commandErrorMessage(reason, "The diagram couldn't be drawn."));
      setDrawing(null);
    }
  }

  return (
    <section aria-label="What goes wrong" className="explain-finding">
      <p className="inspector-label">What goes wrong</p>
      {drawing ? (
        <p className="explain-finding-status">
          <span className="spinner dark" />Claude Code is reading the code and drawing what goes wrong…
          <button className="link-button" onClick={() => onCancel(drawing)} type="button">Cancel</button>
        </p>
      ) : (
        <div className="explain-finding-offer">
          <p>The review didn&rsquo;t draw this one. Claude Code can read the finding and its code and draw how the bug happens, without running anything (up to $1).</p>
          <button className="select-all-button" disabled={Boolean(blocker)} onClick={() => void draw()} title={blocker ?? undefined} type="button">
            Draw what goes wrong
          </button>
        </div>
      )}
      {error && <p className="excerpt-unavailable" role="alert">{error}</p>}
    </section>
  );
}

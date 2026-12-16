import { useState } from "react";

import { commandErrorMessage } from "../../lib/tauri/github";
import { checkerLabel, offeredChecker } from "./checker";
import { CheckerPicker } from "./CheckerPicker";
import { useCheckerChoice } from "./hooks/useCheckerChoice";
import { useDoubleCheckAgents } from "./hooks/useDoubleCheckAgents";
import type { Checker } from "./types";

/**
 * Offers to draw the diagram that explains a finding whose review gave none,
 * such as one reported before reviews drew them, with the agent, model and
 * effort the user picks (kept apart from the double-check's choice). The
 * agent reads only the finding and its code; the diagram then shows in place
 * of this.
 *
 * @param onExplain - Starts drawing under the given id, and settles once the
 * diagram is kept with the finding.
 * @param blocker - Why it can't be drawn now, if it can't.
 */
export function ExplainFindingPanel({ blocker, onExplain, onCancel }: {
  blocker: string | null;
  onExplain: (explanationId: string, checker: Checker) => Promise<unknown>;
  onCancel: (explanationId: string) => void;
}) {
  const { agents, error: listingError, reload } = useDoubleCheckAgents();
  const { checker: chosen, setChecker } = useCheckerChoice("diagram");
  const checker = agents ? offeredChecker(agents, chosen) : null;
  const [drawing, setDrawing] = useState<{ id: string; by: string } | null>(null);
  const [error, setError] = useState("");

  async function draw(by: Checker) {
    const id = `explain-${crypto.randomUUID()}`;
    setChecker(by);
    setDrawing({ id, by: checkerLabel(agents ?? [], by) });
    setError("");
    try {
      await onExplain(id, by);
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
          <span className="spinner dark" />{drawing.by} is reading the code and drawing what goes wrong…
          <button className="link-button" onClick={() => onCancel(drawing.id)} type="button">Cancel</button>
        </p>
      ) : (
        <div className="explain-finding-offer">
          <p>The review didn&rsquo;t draw this one. An agent can read the finding and its code and draw how the bug happens, without running anything.</p>
          <CheckerPicker
            agents={agents}
            blocker={blocker}
            checker={checker}
            error={listingError}
            label="Draw what goes wrong"
            onChange={setChecker}
            onReload={reload}
            onStart={() => checker && void draw(checker)}
            startHint={checker?.agent === "codex"
              ? "Codex reads only the finding and its code, in its read-only sandbox. It counts against your Codex usage."
              : "Claude Code reads only the finding and its code, with no tools. It costs up to $1."}
          />
        </div>
      )}
      {error && <p className="excerpt-unavailable" role="alert">{error}</p>}
    </section>
  );
}

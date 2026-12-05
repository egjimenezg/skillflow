import { useState } from "react";

/** A copyable `claude --resume <id>` that reopens a Claude Code session. */
export function ResumeCommand({ sessionId }: { sessionId: string }) {
  const [copied, setCopied] = useState(false);
  const command = `claude --resume ${sessionId}`;

  async function copy() {
    await navigator.clipboard.writeText(command);
    setCopied(true);
  }

  return (
    <div className="resume-command">
      <code title="Run in the checkout folder to continue this session in Claude Code">{command}</code>
      <button onClick={copy} type="button">{copied ? "Copied" : "Copy"}</button>
    </div>
  );
}

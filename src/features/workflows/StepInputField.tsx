import { useSharedSkillInventory } from "../skills/hooks/useSharedSkillInventory";
import type { WorkflowNode } from "./types";

/**
 * What a step gives its skill ahead of time, as `/<skill> <input>`. The
 * placeholder is the skill's own `argument-hint` when it has one. A step with
 * input runs unattended like any other, so it suits review watches too.
 */
export function StepInputField({ node, onChange, compact = false }: {
  node: WorkflowNode;
  onChange: (input: string) => void;
  /** One line, for the run order list; the graph's inspector gets a text area. */
  compact?: boolean;
}) {
  const { skills } = useSharedSkillInventory();
  const hint = skills.find((skill) => skill.id === node.skillId)?.argument_hint;
  const placeholder = hint ? `Input: ${hint}` : "Input for the skill (optional)";
  const label = `Input for ${node.skillName}`;

  return compact ? (
    <input
      aria-label={label}
      className="step-input"
      maxLength={4000}
      onChange={(event) => onChange(event.target.value)}
      placeholder={placeholder}
      title={`Runs as /${node.skillName} followed by this text.`}
      value={node.input ?? ""}
    />
  ) : (
    <textarea
      aria-label={label}
      className="step-input"
      maxLength={4000}
      onChange={(event) => onChange(event.target.value)}
      placeholder={placeholder}
      rows={3}
      value={node.input ?? ""}
    />
  );
}

import type { Checker, CheckerModel, CheckerOption } from "./types";

/** The effort a model starts at: its own default, else "high", else the middle of its range. */
function startingEffort(model: CheckerModel) {
  if (model.defaultEffort && model.efforts.includes(model.defaultEffort)) return model.defaultEffort;
  if (model.efforts.includes("high")) return "high";
  return model.efforts[Math.floor(model.efforts.length / 2)] ?? "";
}

/** The agents that can check now: installed, with models to choose from. */
export function usableAgents(options: CheckerOption[]) {
  return options.filter((option) => option.installed && option.models.length > 0);
}

/**
 * The checker to offer: the one chosen before while its agent, model and
 * effort are all still offered, else the first usable agent's first model at
 * its starting effort. `null` when no agent can check.
 */
export function offeredChecker(options: CheckerOption[], previous: Checker | null): Checker | null {
  const usable = usableAgents(options);
  if (previous) {
    const model = usable.find((option) => option.agent === previous.agent)?.models.find((candidate) => candidate.id === previous.model);
    if (model?.efforts.includes(previous.effort)) return previous;
  }
  const first = usable[0];
  return first ? withModel(first, first.models[0]) : null;
}

/** That model of the agent at its starting effort. */
export function withModel(option: CheckerOption, model: CheckerModel): Checker {
  return { agent: option.agent, model: model.id, effort: startingEffort(model) };
}

/**
 * Changes one part of the checker, keeping the rest when it still fits: a new
 * agent starts at its first model, and a new model keeps the effort if it
 * offers it.
 */
export function changeChecker(options: CheckerOption[], checker: Checker, change: Partial<Checker>): Checker {
  const option = options.find((candidate) => candidate.agent === (change.agent ?? checker.agent));
  if (!option?.models.length) return checker;
  if (change.agent && change.agent !== checker.agent) return withModel(option, option.models[0]);
  const model = option.models.find((candidate) => candidate.id === (change.model ?? checker.model)) ?? option.models[0];
  const effort = change.effort ?? checker.effort;
  return { agent: option.agent, model: model.id, effort: model.efforts.includes(effort) ? effort : startingEffort(model) };
}

/** "Codex · GPT-6.2-Sol · high effort", with the model's name when the agent still lists it. */
export function checkerLabel(options: CheckerOption[], checker: Checker) {
  const option = options.find((candidate) => candidate.agent === checker.agent);
  const agentName = option?.name ?? (checker.agent === "codex" ? "Codex" : "Claude Code");
  const modelName = option?.models.find((model) => model.id === checker.model)?.name ?? checker.model;
  return `${agentName} · ${modelName} · ${checker.effort} effort`;
}

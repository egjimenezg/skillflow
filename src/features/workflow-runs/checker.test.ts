import { describe, expect, it } from "vitest";

import { changeChecker, checkerLabel, offeredChecker } from "./checker";
import type { CheckerOption } from "./types";

const claude: CheckerOption = {
  agent: "claude", name: "Claude Code", installed: true, problem: null,
  models: [
    { id: "opus", name: "Opus", description: null, efforts: ["low", "medium", "high", "xhigh", "max"], defaultEffort: "high" },
    { id: "haiku", name: "Haiku", description: null, efforts: ["low", "medium", "high", "xhigh", "max"], defaultEffort: "high" },
  ],
};
const codex: CheckerOption = {
  agent: "codex", name: "Codex", installed: true, problem: null,
  models: [
    { id: "gpt-sol", name: "GPT-Sol", description: null, efforts: ["low", "medium", "high", "ultra"], defaultEffort: "low" },
    { id: "gpt-luna", name: "GPT-Luna", description: null, efforts: ["low", "medium"], defaultEffort: null },
  ],
};
const notInstalled: CheckerOption = { ...codex, installed: false, problem: "Codex isn't installed.", models: [] };

describe("offeredChecker", () => {
  it("keeps the previous choice while it is still offered, and otherwise starts at the first usable agent", () => {
    expect({
      kept: offeredChecker([claude, codex], { agent: "codex", model: "gpt-sol", effort: "ultra" }),
      modelGone: offeredChecker([claude, codex], { agent: "codex", model: "gpt-old", effort: "low" }),
      agentGone: offeredChecker([claude, notInstalled], { agent: "codex", model: "gpt-sol", effort: "low" }),
      firstUsable: offeredChecker([notInstalled, codex], null),
      none: offeredChecker([notInstalled], null),
    }).toEqual({
      kept: { agent: "codex", model: "gpt-sol", effort: "ultra" },
      modelGone: { agent: "claude", model: "opus", effort: "high" },
      agentGone: { agent: "claude", model: "opus", effort: "high" },
      firstUsable: { agent: "codex", model: "gpt-sol", effort: "low" },
      none: null,
    });
  });
});

describe("changeChecker", () => {
  const options = [claude, codex];

  it("starts a new agent at its first model, and keeps the effort for a new model that offers it", () => {
    const onOpus = { agent: "claude" as const, model: "opus", effort: "max" };

    expect({
      newAgent: changeChecker(options, onOpus, { agent: "codex" }),
      newModel: changeChecker(options, onOpus, { model: "haiku" }),
      effortNotOffered: changeChecker(options, { agent: "codex", model: "gpt-sol", effort: "high" }, { model: "gpt-luna" }),
      newEffort: changeChecker(options, onOpus, { effort: "low" }),
    }).toEqual({
      newAgent: { agent: "codex", model: "gpt-sol", effort: "low" },
      newModel: { agent: "claude", model: "haiku", effort: "max" },
      effortNotOffered: { agent: "codex", model: "gpt-luna", effort: "medium" },
      newEffort: { agent: "claude", model: "opus", effort: "low" },
    });
  });
});

describe("checkerLabel", () => {
  it("names the agent and the model as the agent lists them", () => {
    expect([
      checkerLabel([claude, codex], { agent: "codex", model: "gpt-sol", effort: "high" }),
      checkerLabel([], { agent: "claude", model: "opus", effort: "max" }),
    ]).toEqual(["Codex · GPT-Sol · high effort", "Claude Code · opus · max effort"]);
  });
});

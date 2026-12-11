import { describe, expect, it } from "vitest";

import type { StepQuestion } from "../../lib/tauri/types";
import { answerMessage, choose, isAnswered, unanswered } from "./stepAnswers";

function question(text: string, multiSelect = false): StepQuestion {
  return { question: text, header: null, options: [{ label: "v2", description: null }, { label: "v3", description: null }], multiSelect };
}

describe("choose", () => {
  it("keeps one option for a single choice and toggles options for a multiple choice", () => {
    const single = choose(question("Which?"), choose(question("Which?"), unanswered, "v2"), "v3");
    const multiple = question("Which?", true);
    const both = choose(multiple, choose(multiple, unanswered, "v2"), "v3");

    expect({ single: single.chosen, both: both.chosen, toggledOff: choose(multiple, both, "v2").chosen })
      .toEqual({ single: ["v3"], both: ["v2", "v3"], toggledOff: ["v3"] });
  });
});

describe("answerMessage", () => {
  it("pairs each question with what the user picked and wrote", () => {
    const questions = [question("Which release?"), question("Which platforms?", true)];
    const answers = [{ chosen: ["v3"], written: "" }, { chosen: ["v2", "v3"], written: " only macOS for now " }];

    expect(answerMessage(questions, answers)).toBe(
      "1. Which release?\nAnswer: v3\n\n2. Which platforms?\nAnswer: v2, v3. only macOS for now",
    );
  });

  it("numbers nothing when there is one question", () => {
    expect(answerMessage([question("Which release?")], [{ chosen: [], written: "the next one" }]))
      .toBe("Which release?\nAnswer: the next one");
  });

  it("counts written text alone as an answer", () => {
    expect([isAnswered(unanswered), isAnswered({ chosen: [], written: "  " }), isAnswered({ chosen: [], written: "x" })])
      .toEqual([false, false, true]);
  });
});

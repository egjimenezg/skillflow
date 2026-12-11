import type { StepQuestion } from "../../lib/tauri/types";

/** What the user picked and wrote for one question. */
export type QuestionAnswer = { chosen: string[]; written: string };

export const unanswered: QuestionAnswer = { chosen: [], written: "" };

/** Picks an option: the only one for a single-choice question, one more (or one less) for a multiple-choice one. */
export function choose(question: StepQuestion, answer: QuestionAnswer, label: string): QuestionAnswer {
  if (!question.multiSelect) return { ...answer, chosen: [label] };
  const chosen = answer.chosen.includes(label)
    ? answer.chosen.filter((other) => other !== label)
    : [...answer.chosen, label];
  return { ...answer, chosen };
}

export function isAnswered(answer: QuestionAnswer) {
  return answer.chosen.length > 0 || answer.written.trim() !== "";
}

/**
 * The message the step's session gets: each question with what the user
 * picked and wrote, in the order it asked them.
 */
export function answerMessage(questions: StepQuestion[], answers: QuestionAnswer[]): string {
  const lines = questions.map((question, index) => {
    const answer = answers[index] ?? unanswered;
    const parts = [answer.chosen.join(", "), answer.written.trim()].filter(Boolean);
    return `${questions.length > 1 ? `${index + 1}. ` : ""}${question.question}\nAnswer: ${parts.join(". ") || "(no answer)"}`;
  });
  return lines.join("\n\n");
}

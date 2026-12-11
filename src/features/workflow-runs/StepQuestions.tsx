import { useState } from "react";

import { commandErrorMessage } from "../../lib/tauri/github";
import { answerStep } from "../../lib/tauri/workflowRuns";
import { answerMessage, choose, isAnswered, unanswered, type QuestionAnswer } from "./stepAnswers";
import type { RunStep, WorkflowRun } from "./types";

/**
 * The questions a step of the run asked, if one is waiting for an answer.
 * Answering sends them to the step, which goes on in the same session; the
 * run stays paused until then, or until it is cancelled.
 */
export function StepQuestions({ run }: { run: WorkflowRun }) {
  const step = run.steps.find((candidate) => candidate.status === "needsInput" && candidate.asked);
  // Keyed by step, so a later question starts with a fresh form.
  return step ? <QuestionsForm key={`${step.nodeId}:${step.asked?.questions.map((q) => q.question).join("|")}`} runId={run.id} step={step} /> : null;
}

function QuestionsForm({ runId, step }: { runId: string; step: RunStep }) {
  const questions = step.asked?.questions ?? [];
  const [answers, setAnswers] = useState<QuestionAnswer[]>(() => questions.map(() => unanswered));
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const complete = answers.every(isAnswered);

  const update = (index: number, change: (answer: QuestionAnswer) => QuestionAnswer) =>
    setAnswers((current) => current.map((answer, other) => other === index ? change(answer) : answer));

  async function send() {
    setSending(true);
    setError("");
    try {
      await answerStep(runId, step.nodeId, answerMessage(questions, answers));
    } catch (reason) {
      setError(commandErrorMessage(reason, "The answer couldn't be sent."));
      setSending(false);
    }
  }

  return (
    <section aria-labelledby={`asked-${step.nodeId}`} className="step-questions">
      <p className="section-kicker">WAITING FOR YOUR ANSWER</p>
      <h3 id={`asked-${step.nodeId}`}>{step.skillName} asks</h3>
      {step.asked?.message && <p className="inspector-value">{step.asked.message}</p>}
      {questions.map((question, index) => (
        <fieldset className="step-question" key={index}>
          <legend>{question.header && <span className="question-header">{question.header}</span>}{question.question}</legend>
          {question.options.map((option) => (
            <label className="question-option" key={option.label}>
              <input
                checked={answers[index].chosen.includes(option.label)}
                name={`question-${index}`}
                onChange={() => update(index, (answer) => choose(question, answer, option.label))}
                type={question.multiSelect ? "checkbox" : "radio"}
              />
              <span><strong>{option.label}</strong>{option.description && <small>{option.description}</small>}</span>
            </label>
          ))}
          <textarea
            aria-label={question.options.length ? `More about: ${question.question}` : `Answer: ${question.question}`}
            className="step-input"
            maxLength={2000}
            onChange={(event) => update(index, (answer) => ({ ...answer, written: event.target.value }))}
            placeholder={question.options.length ? "Anything to add, or your own answer (optional)" : "Your answer"}
            rows={2}
            value={answers[index].written}
          />
        </fieldset>
      ))}
      {error && <p className="run-error" role="alert">{error}</p>}
      <button className="load-button" disabled={!complete || sending} onClick={send} type="button">
        {sending ? <><span className="spinner" />Sending…</> : "Answer and continue"}
      </button>
    </section>
  );
}

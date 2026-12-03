import { afterEach, expect, it } from "vitest";
import { setLocale } from "@/i18n";
import { pendingAskUserQuestionsInteraction as example } from "@/fixtures/issueThreadInteractionFixtures";
import opening from "../../../server/src/onboarding-assets/first-task/opening-question.json";
import { openingQuestionDisplay } from "./onboarding-opening-copy";

afterEach(() => setLocale("en"));

it("translates the seeded onboarding card in both thread views without changing answer IDs or ordinary questions", () => {
  const question = {
    ...example.payload.questions[0]!,
    id: "first-task-opening",
    prompt: opening.prompt,
    options: opening.options,
  };
  const payload = { ...example.payload, submitLabel: opening.submitLabel, questions: [question] };
  const seeded = { ...example, payload, idempotencyKey: `onboarding-first-task:${example.issueId}:opening-question` };
  setLocale("zh-CN");
  const shown = openingQuestionDisplay(seeded);
  expect(shown.questions[0]?.prompt).toBe("你想先做什么？");
  expect(shown.questions[0]?.options.map(({ id, label }) => [id, label])).toEqual([
    ["interview", "先问我几个问题，再提出计划和执行计划的智能体团队。"],
    ["task", "我已经想好了一项任务"],
  ]);
  expect(shown.questions[0]?.options[1]?.freeText).toBe(true);
  expect(shown.submitLabel).toBe("继续");
  expect(openingQuestionDisplay({ ...seeded, idempotencyKey: null })).toBe(payload);
  expect(question.prompt).toBe(opening.prompt);
  setLocale("en");
  expect(openingQuestionDisplay(seeded)).toEqual(payload);
});


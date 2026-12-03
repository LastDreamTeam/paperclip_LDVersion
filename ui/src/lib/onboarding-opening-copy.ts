import type { AskUserQuestionsInteraction } from "@paperclipai/shared";
import { translateUiLiteral } from "@/i18n/LegacyLiteralLocalizer";

/** Only the server-seeded opening card has this issue-specific provenance. */
export function openingQuestionDisplay(interaction: AskUserQuestionsInteraction) {
  const { payload } = interaction;
  if (interaction.idempotencyKey !== `onboarding-first-task:${interaction.issueId}:opening-question`) return payload;

  return {
    ...payload,
    submitLabel: payload.submitLabel === "Continue" ? translateUiLiteral("Continue") : payload.submitLabel,
    questions: payload.questions.map((question) => question.id === "first-task-opening" ? {
      ...question,
      prompt: translateUiLiteral(question.prompt),
      options: question.options.map((option) => ({
        ...option,
        label: translateUiLiteral(option.label),
        description: option.description ? translateUiLiteral(option.description) : option.description,
      })),
    } : question),
  };
}

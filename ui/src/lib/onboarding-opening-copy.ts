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

/** Match the shipped greeting while preserving the original author name and any customized text. */
export function onboardingGreetingDisplay(body: string, authorizationReason?: string | null): string {
  if (authorizationReason !== "onboarding first-task greeting") return body;
  const prefix = "Welcome to Paperclip! I'm ";
  const suffix = ", your first agent teammate. Pick how you'd like to start and I'll take it from there.";
  if (!body.startsWith(prefix) || !body.endsWith(suffix)) return body;
  return translateUiLiteral(
    "Welcome to Paperclip! I'm {{value1}}, your first agent teammate. Pick how you'd like to start and I'll take it from there.",
    [body.slice(prefix.length, -suffix.length)],
  );
}

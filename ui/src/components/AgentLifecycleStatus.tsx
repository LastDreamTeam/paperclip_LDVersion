import { translateUiLiteral, useUiLiteralLocale } from "@/i18n/LegacyLiteralLocalizer";
import { useLayoutEffect, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { agentsApi } from "../api/agents";
import { queryKeys } from "../lib/queryKeys";
import type { Agent, AgentLifecycleState } from "@paperclipai/shared";
import { Loader2, Pause } from "lucide-react";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";

const phases = {
  preparing: ["Preparing agent", "Required resources are being prepared. Work stays queued."],
  verifying: ["Verifying agent", "The saved execution configuration is being checked. Work stays queued."],
  pausing: ["Pausing agent"],
  resuming: ["Resuming agent"],
  terminating: ["Terminating agent", "Stopping execution before resource cleanup."],
  cleaning_up: ["Cleaning up agent", "Required resources are being removed. Termination is not complete."],
} satisfies Partial<Record<AgentLifecycleState, [string, string?]>>;

const failedPhases = {
  preparing: "Agent preparation failed", verifying: "Agent verification failed",
  pausing: "Agent pause failed", resuming: "Agent resume failed",
  terminating: "Agent termination failed", cleaning_up: "Agent cleanup failed",
};

// These are the fixed messages produced by the lifecycle worker. Keep messages from
// other versions and adapters verbatim, including any user-provided details.
const failureReasons = new Set([
  "Set the responsible user before selecting this agent's AI connection.",
  "Connect an AI account and choose the responsible user's personal default for this provider.",
  "The selected AI connection is unavailable. Choose an available connection in Configuration.",
  "Choose an AI connection compatible with this agent's harness and model in Configuration.",
  "Reconnect or validate the selected AI account in Configuration.",
  "The credential is not shared with the responsible user. Ask its owner for access or choose an authorized connection.",
  "The execution test did not pass. Open Configuration and run the agent test to inspect the failed checks.",
  "This agent's environment requires a managed AI connection and an isolated Runner home. Check both in Configuration, then retry.",
  "Authentication failed. Check the agent's AI connection or sign in to its execution tool, then retry.",
  "The selected model is unavailable. Choose a model supported by the agent's AI connection in Configuration, then retry.",
  "The execution command was not found. Check the command and its installation in the agent's environment, then retry.",
  "The working directory is unavailable. Check the working directory in Configuration, then retry.",
  "The execution test timed out. Paperclip will retry automatically. If this continues, run the agent test in Configuration.",
  "The execution test did not return the expected response. Run the agent test in Configuration to inspect the failed checks.",
  "The remote Runner is being updated to match this Paperclip version. Paperclip will check again automatically.",
  "The test environment is unavailable. Check the agent's environment in Configuration. Paperclip will retry automatically.",
  "A required plugin is unavailable. Check the plugin's status in Settings. Paperclip will retry automatically.",
  "A required plugin returned an invalid result. Check the plugin's status in Settings. Paperclip will retry automatically.",
  "Paperclip could not complete this step. It will retry automatically. If this continues, contact your instance administrator.",
]);
const failurePhases = [
  "Agent preparation", "Execution configuration check", "Stopping agent execution",
  "Starting agent resources", "Agent resource cleanup", "Agent setup",
];
const failureStages = ["required plugin step", "finding required plugins", "saving progress"];
const pausedVerification = "Automatic verification is paused. Update Configuration or choose Retry now.";

function lifecycleErrorDisplay(message: string) {
  const separator = " failed. ";
  const split = message.indexOf(separator);
  if (split < 0) return message;
  const [phase, stage, ...extra] = message.slice(0, split).split(": ");
  const detail = message.slice(split + separator.length);
  const paused = detail.endsWith(` ${pausedVerification}`);
  const reason = paused ? detail.slice(0, -(pausedVerification.length + 1)) : detail;
  if (!failurePhases.includes(phase) || extra.length || (stage !== undefined && !failureStages.includes(stage)) || !failureReasons.has(reason)) {
    return message;
  }

  const step = stage === undefined ? translateUiLiteral(phase)
    : translateUiLiteral(`{{value1}}: ${stage}`, [translateUiLiteral(phase)]);
  const failure = translateUiLiteral("{{value1}} failed. {{value2}}", [step, translateUiLiteral(reason)]);
  return paused ? translateUiLiteral(`{{value1}} ${pausedVerification}`, [failure]) : failure;
}

function pendingPhase(state?: AgentLifecycleState) {
  return state && state in phases ? phases[state as keyof typeof phases] : undefined;
}

export function agentSetupInProgress(state?: AgentLifecycleState) {
  return state === "preparing" || state === "pausing" || state === "resuming";
}

export function agentLifecycleRefetchInterval(state?: AgentLifecycleState) {
  return pendingPhase(state) ? 2_000 : 30_000;
}

/** Poll lifecycle fields without refreshing the record used by editable forms. */
export function useAgentLifecycleStatus(agent?: Agent) {
  return useQuery({
    queryKey: [...queryKeys.agents.detail(agent?.id ?? ""), "lifecycle", agent?.companyId],
    queryFn: () => agentsApi.get(agent!.id, agent!.companyId),
    enabled: Boolean(agent),
    select: current => ({ status: current.status, pauseReason: current.pauseReason, pausedAt: current.pausedAt, lifecycleState: current.lifecycleState,
      lifecycleVersion: current.lifecycleVersion, lifecycleError: current.lifecycleError }),
    refetchInterval: query => agentLifecycleRefetchInterval(query.state.data?.lifecycleState ?? agent?.lifecycleState),
  });
}

type PauseState = "pausing" | "paused" | "resuming";

export function AgentPausePill({ state }: { state?: PauseState }) {
  useUiLiteralLocale();
  const shell = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const element = shell.current;
    const label = element?.querySelector<HTMLElement>('[data-active="true"]');
    if (!element || !label) return;
    const measure = () => element.style.setProperty("--pause-label-width", `${label.getBoundingClientRect().width}px`);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(label);
    return () => observer.disconnect();
  }, [state]);

  return (
    <span role="status" aria-live="polite" className="relative inline-flex shrink-0 items-center">
      <span className="sr-only">{state && translateUiLiteral(state === "paused" ? "Paused" : phases[state][0])}</span>
      <span ref={shell} aria-hidden="true" data-visible={Boolean(state)}
        className="agent-pause-status relative inline-flex h-6 min-w-6 items-center overflow-hidden rounded-full bg-secondary px-2 text-xs font-medium whitespace-nowrap text-secondary-foreground">
        {(["pausing", "paused", "resuming"] as const).map((phase) => {
          const label = translateUiLiteral(phase === "paused" ? "Paused" : phases[phase][0]);
          const Icon = phase === "paused" ? Pause : Loader2;
          return (
            <span key={phase} data-active={phase === state} className="agent-pause-label absolute inset-y-0 left-2 flex w-max items-center gap-1">
              <Icon className={phase !== "paused" && phase === state ? "size-3 motion-safe:animate-spin" : "size-3"} />
              {label}
            </span>
          );
        })}
      </span>
    </span>
  );
}

export function AgentLifecycleStatus({ agent, onRetry, retryPending, refreshError = false }: {
  agent: Pick<Agent, "lifecycleState" | "lifecycleError">;
  onRetry: () => void;
  retryPending: boolean;
  refreshError?: boolean;
}) {
  useUiLiteralLocale();
  const inline = !agent.lifecycleError && (agent.lifecycleState === "pausing" || agent.lifecycleState === "resuming");
  const phase = inline ? undefined : pendingPhase(agent.lifecycleState);
  if (!phase && !refreshError) return null;
  return <div role="status" aria-live="polite" className="space-y-2 text-sm">
    {refreshError && <p className="text-destructive">Could not refresh agent lifecycle status.</p>}
    {phase && <div className="flex flex-wrap items-center gap-2">
      <Badge variant={agent.lifecycleError ? "destructive" : "secondary"}>
        {!agent.lifecycleError && <Loader2 aria-hidden="true" className="mr-1 size-3 animate-spin motion-reduce:animate-none" />}
        {translateUiLiteral(agent.lifecycleError ? failedPhases[agent.lifecycleState as keyof typeof failedPhases] : phase[0])}
      </Badge>
      {!agent.lifecycleError && phase[1] && <span className="text-muted-foreground">{translateUiLiteral(phase[1])}</span>}
    </div>}
    {phase && agent.lifecycleError && <div className="flex flex-wrap items-center gap-2 text-destructive">
      <span>{lifecycleErrorDisplay(agent.lifecycleError)}</span>
      <Button variant="outline" size="sm" disabled={retryPending} onClick={onRetry}>
        {translateUiLiteral(retryPending ? "Retrying…" : "Retry now")}
      </Button>
    </div>}
    {phase && agent.lifecycleError && <p className="text-muted-foreground">{translateUiLiteral(agent.lifecycleState === "verifying" || agent.lifecycleState === "resuming"
      ? "Retry now checks the saved configuration again immediately."
      : "Paperclip retries automatically; Retry now checks again immediately.")}</p>}
  </div>;
}

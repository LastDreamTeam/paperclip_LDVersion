export const CODEX_LAUNCH_CONTRACT_ACTION =
  "Codex did not start because its launch arguments exceeded the Runner limits. Update the Paperclip Runner integration, then retry the task.";

/** Match the authenticated Runner command envelope, including those stored by older releases. */
export function rejectedCodexLaunchContract(message: string | null): boolean {
  const match = message?.match(/^(?:runner_(?:local_connect_failed|direct_wss_failed|ingress_unavailable): )?PRP command run\.prepare (failed|rejected): (\{.*\})$/);
  if (!match) return false;
  try {
    const response = JSON.parse(match[2]!);
    return response?.commandType === "run.prepare" && response.status === match[1]
      && response.result?.code === "command_execution_failed"
      && response.result.message === "Codex arguments exceed the bounded launch contract";
  } catch {
    return false;
  }
}

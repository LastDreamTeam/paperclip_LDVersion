export const CODEX_LAUNCH_CONTRACT_ACTION =
  "Codex did not start because its launch arguments exceeded the Runner limits. Update the Paperclip Runner integration, then retry the task.";
export const CODEX_SANDBOX_HELPER_ACTION =
  "Codex could not start its sandbox helper. Verify the managed Codex installation and the Paperclip Runner's Debian 12 helper, then retry the task.";

export function rejectedCodexSandboxHelper(failure: { provider: string; phase: string; message: string } | null): boolean {
  return failure?.provider === "openai" && failure.phase === "startup" &&
    /^error creating thread: failed to load AGENTS\.md instructions for environment `local`: fs sandbox helper failed with status exit status: 1: bwrap: execvp [^\r\n]+\/arg0-linux\/[^/\r\n]+\/codex-linux-sandbox: Permission denied\s*$/.test(failure.message);
}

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

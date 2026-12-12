import { readFileSync } from "node:fs";

export const deploymentBranch = "main_ld";
export const deploymentRepository = "LastDreamTeam/paperclip_LDVersion";
const api = `https://api.github.com/repos/${deploymentRepository}`;

function stamp(root: URL, name: string): string | undefined {
  try {
    return readFileSync(new URL(name, root), "utf8").trim();
  } catch {
    return undefined;
  }
}

/** Only the fork's source tree / marked deployment opts in. Stock packages retain their installer. */
export function usesBranchUpdates(root: URL, env: Record<string, string | undefined> = process.env) {
  return (env.PAPERCLIP_UPDATE_CHANNEL ?? stamp(root, ".paperclip-update-channel")) === deploymentBranch;
}

function fullSha(value: unknown) {
  return typeof value === "string" && /^[a-f0-9]{40}$/i.test(value.trim()) ? value.trim().toLowerCase() : null;
}

/** Do not identify an installed build by CalVer or by the checkout of the caller. */
export function installedBranchSha(
  root: URL,
  env: Record<string, string | undefined>,
  fallback: () => string | null,
) {
  const stamped = env.PAPERCLIP_BUILD_COMMIT?.trim() || stamp(root, ".paperclip-build-commit");
  if (stamped) return fullSha(stamped);
  return fullSha(stamp(root, ".paperclip-zh-revision")) ?? fullSha(fallback());
}

type BranchState = "current" | "available" | "local_ahead" | "diverged" | "unknown";

/** Compare immutable commits. A rollback, force push or failed lookup is never an upgrade. */
export async function checkBranchUpdate(currentSha: string | null, fetchImpl = fetch) {
  const installed = fullSha(currentSha);
  let targetSha: string | null = null;
  function report(status: BranchState, error?: string) {
    return {
      repository: deploymentRepository,
      channel: deploymentBranch,
      currentSha: installed,
      targetSha,
      status,
      updateAvailable: status === "unknown" ? null : status === "available",
      checkedAt: new Date().toISOString(),
      ...(error ? { error } : {}),
    };
  }
  if (!installed) return report("unknown", "missing_build_commit");
  const signal = AbortSignal.timeout(5000);
  async function query(path: string) {
    const response = await fetchImpl(`${api}/${path}`, {
      signal, redirect: "error", headers: { Accept: "application/vnd.github+json" },
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(`github_http_${response.status}`);
    }
    return await response.json();
  }
  try {
    const ref = await query(`git/ref/heads/${deploymentBranch}`);
    targetSha = fullSha(ref?.object?.sha);
    if (!targetSha || ref.ref !== `refs/heads/${deploymentBranch}` || ref.object.type !== "commit") {
      return report("unknown", "invalid_branch_ref");
    }
    if (targetSha === installed) return report("current");
    const comparison = await query(`compare/${installed}...${targetSha}?per_page=1`);
    switch (comparison?.status) {
      case "ahead": return report("available");
      case "behind": return report("local_ahead");
      case "diverged": return report("diverged");
      default: return report("unknown", "invalid_comparison");
    }
  } catch (error) {
    const reason = error instanceof Error && /^github_http_\d{3}$/.test(error.message)
      ? error.message : signal.aborted ? "github_timeout" : "github_unavailable";
    return report("unknown", reason);
  }
}

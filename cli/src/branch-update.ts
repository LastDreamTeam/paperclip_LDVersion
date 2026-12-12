import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { installedBranchSha, usesBranchUpdates } from "@paperclipai/shared/branch-update";

// Both cli/src/*.ts and the esbuild output cli/dist/index.js live two levels below the deployment.
const root = new URL("../../", import.meta.url);

export function isBranchDeployment() {
  return usesBranchUpdates(root);
}

export function installedCliSha() {
  return installedBranchSha(root, process.env, () => {
    if (!existsSync(new URL(".git", root))) return null;
    try {
      return execFileSync("git", ["rev-parse", "HEAD"], {
        cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 1500,
      });
    } catch {
      return null;
    }
  });
}

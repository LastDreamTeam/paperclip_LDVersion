import { execFile } from "node:child_process";
import { paperclipRunnerSupportsPlatform } from "@paperclipai/shared";
import { bookwormRunnerCandidate, bookwormRunnerQualificationCurrent, qualifyBookwormRunner } from "./local-bookworm-runner.js";

type LocalRunnerTarget = {
  driver: "local";
  platform: NodeJS.Platform;
  architecture: string;
  libc?: "glibc" | "unknown";
  glibcVersion?: string;
};

function probeLibcCommand(command: string, args: string[], env?: NodeJS.ProcessEnv): Promise<string | undefined> {
  return new Promise(resolve => {
    execFile(command, args, {
      encoding: "utf8", timeout: 1_000, killSignal: "SIGKILL", maxBuffer: 1_024,
      ...(env ? { env } : {}),
    }, (error, output) => resolve(error ? undefined : output));
  });
}

async function detectLocalRunnerTarget(): Promise<LocalRunnerTarget> {
  const target: LocalRunnerTarget = {
    driver: "local", platform: process.platform, architecture: process.arch,
  };
  if (target.platform !== "linux") return target;
  target.libc = "unknown";
  try {
    const stdout = await probeLibcCommand("getconf", ["GNU_LIBC_VERSION"]);
    let version = /^glibc\s+(\d+\.\d+(?:\.\d+)?)$/.exec(stdout?.trim() ?? "")?.[1];
    if (stdout === undefined && target.architecture === "x64") {
      // On a cold start getconf may time out. The x86-64 system loader reports
      // the ABI it implements, including when getconf is absent from PATH.
      const loader = await probeLibcCommand("/lib64/ld-linux-x86-64.so.2", ["--version"], { LC_ALL: "C" });
      const firstLine = loader?.split("\n", 1)[0]?.trimEnd() ?? "";
      version = /^ld\.so \((?:GNU libc|[^()]*\bGLIBC [0-9][^()]*)\) stable release version (\d+\.\d+(?:\.\d+)?)\.$/.exec(firstLine)?.[1];
    }
    if (version) {
      target.libc = "glibc";
      target.glibcVersion = version;
    }
  } catch {}
  return target;
}

let localTarget = await detectLocalRunnerTarget();
let qualifiedBookwormRunner = await qualifyBookwormRunner(localTarget);
let selectionRecovery: Promise<void> | undefined;

/** Recover one failed startup probe after adapter loading, without polling. */
export function ensureLocalAgentRunnerPlatformReady(): Promise<void> {
  if (selectionRecovery) return selectionRecovery;
  if (localTarget.libc !== "unknown" && (!bookwormRunnerCandidate(localTarget) || qualifiedBookwormRunner)) return Promise.resolve();
  selectionRecovery = (async () => {
    localTarget = await detectLocalRunnerTarget();
    qualifiedBookwormRunner = await qualifyBookwormRunner(localTarget);
  })();
  return selectionRecovery;
}

export function localAgentRunnerTarget(): LocalRunnerTarget {
  return { ...localTarget };
}

export function localPaperclipRunnerSupported(): boolean {
  const target = localAgentRunnerTarget();
  return paperclipRunnerSupportsPlatform("codex_local", target.platform, target.architecture, target.libc, target.glibcVersion)
    || localBookwormCodexRunnerSupported(target);
}

export function localBookwormCodexRunnerSupported(target: {
  driver: string; platform?: string; architecture?: string; libc?: string; glibcVersion?: string;
}): boolean {
  return target.driver === "local" && !!bookwormRunnerCandidate(target)
    && target.platform === localTarget.platform && target.architecture === localTarget.architecture
    && target.libc === localTarget.libc && target.glibcVersion === localTarget.glibcVersion
    && bookwormRunnerQualificationCurrent(qualifiedBookwormRunner);
}

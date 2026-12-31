import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { accessSync, constants, statSync } from "node:fs";
import { access, readFile, stat } from "node:fs/promises";
import { basename, dirname, isAbsolute, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// Native Debian 12 x86-64 release from the upstream v2026.1221.0 Runner
// sources, Cargo.lock and protocol. Re-qualify the executable on upgrades.
// The historical LD7 image downloader targets a different protocol revision.
export const BOOKWORM_RUNNER_SHA256 = "1ee32c167d256ac7ab9b448d6edd0852a8a638d90ef5e7066133607e994163cf";

type RunnerPlatform = { platform?: string; architecture?: string; libc?: string; glibcVersion?: string };
type FileIdentity = { dev: bigint; ino: bigint; size: bigint; mtimeNs: bigint; ctimeNs: bigint; mode: bigint };
export type QualifiedBookwormRunner = { path: string; identity: string; configuredPath: string | undefined };

export function bookwormRunnerCandidate(target: RunnerPlatform): string | undefined {
  if (target.platform !== "linux" || target.architecture !== "x64" || target.libc !== "glibc"
    || !/^2\.3[4-8](?:\.\d+)?$/.test(target.glibcVersion ?? "")) return undefined;
  const serverRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const runnerRoot = basename(serverRoot) === "src"
    ? resolve(serverRoot, "../../packages/paperclip-runner/dist")
    : resolve(serverRoot, "vendor/paperclip-runner");
  return resolve(runnerRoot, "bin/ld-bookworm-x64/paperclip-runnerd");
}

function identity(value: FileIdentity): string {
  return `${value.dev}:${value.ino}:${value.size}:${value.mtimeNs}:${value.ctimeNs}:${value.mode}`;
}

function supportsNativeCodex(value: unknown): boolean {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const metadata = value as Record<string, unknown>;
  const prp = metadata.prp as Record<string, unknown> | undefined;
  const capabilities = metadata.durableSessionCapabilities;
  return metadata.schema === "paperclip-runner/runnerd-build-metadata/v1"
    && metadata.binaryName === "paperclip-runnerd" && metadata.packageName === "@paperclipai/paperclip-runner"
    && metadata.binaryContractVersion === 2 && metadata.nativeExecutionVersion === 1 && metadata.harnessDriverVersion === 1
    && prp?.name === "paperclip.runner" && prp.minimumVersion === 1 && prp.maximumVersion === 2
    && Array.isArray(metadata.prpTransportModes) && metadata.prpTransportModes.includes("dial_ws_loopback")
    && Array.isArray(capabilities)
    && ["unlimited_runtime", "connection_lease_renewal"].every(capability => capabilities.includes(capability));
}

/** One bounded startup probe, without a provider, account, network request or runtime session. */
export async function qualifyBookwormRunner(
  target: RunnerPlatform,
  configuredPath = process.env.PAPERCLIP_RUNNER_BINARY,
): Promise<QualifiedBookwormRunner | undefined> {
  const packaged = bookwormRunnerCandidate(target);
  if (!packaged || (configuredPath && !isAbsolute(configuredPath))) return undefined;
  try {
    // Match native-codex-runner's precedence. A usable but unqualified override
    // must not qualify its packaged fallback while execution uses the override.
    const path = configuredPath && await access(configuredPath, constants.R_OK | constants.X_OK).then(() => true, () => false)
      ? configuredPath : packaged;
    await access(path, constants.R_OK | constants.X_OK);
    const before = await stat(path, { bigint: true });
    if (!before.isFile() || createHash("sha256").update(await readFile(path)).digest("hex") !== BOOKWORM_RUNNER_SHA256) return undefined;
    const stdout = await new Promise<string>((resolveOutput, reject) => {
      execFile(path, ["--build-metadata"], {
        encoding: "utf8", timeout: 2_000, killSignal: "SIGKILL", maxBuffer: 16 * 1024, env: {},
      }, (error, output) => error ? reject(error) : resolveOutput(output));
    });
    if (!supportsNativeCodex(JSON.parse(stdout)) || identity(before) !== identity(await stat(path, { bigint: true }))) return undefined;
    return { path, identity: identity(before), configuredPath };
  } catch {
    return undefined;
  }
}

/** Never reuse a qualification after an override change, replacement or chmod. */
export function bookwormRunnerQualificationCurrent(qualified: QualifiedBookwormRunner | undefined): boolean {
  if (!qualified || qualified.configuredPath !== process.env.PAPERCLIP_RUNNER_BINARY) return false;
  if (qualified.configuredPath && qualified.path !== qualified.configuredPath) {
    try {
      accessSync(qualified.configuredPath, constants.R_OK | constants.X_OK);
      return false; // A newly usable override now takes precedence over the qualified package.
    } catch { /* The same packaged fallback is still selected. */ }
  }
  try { return identity(statSync(qualified.path, { bigint: true })) === qualified.identity; }
  catch { return false; }
}

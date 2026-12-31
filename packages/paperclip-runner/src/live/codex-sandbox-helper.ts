import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { constants, type BigIntStats } from "node:fs";
import { access, lstat, open, readdir, readFile, realpath } from "node:fs/promises";
import { basename, delimiter, dirname, isAbsolute, join, relative, sep } from "node:path";
import { promisify } from "node:util";
import { codexExecutableReadOnlyRoots } from "../drivers/codex/codex-security-config.js";

// Official Linux x86_64 platform and JS package pairs. Unknown or explicitly
// customized providers keep their launch.
const supported = [
  { binarySize: 298309560, binary: "880819aab735adcf16f36cd628940b9f1e652a36c01d10a5d32f83cc84902971",
    jsSize: 9154, js: "e14fc83739c13c1074b12bd1acce4010c893c7f6fbfc1593b4a31d74cabb57af" },
  { binarySize: 302638264, binary: "fd23df981d9e8453e0ce40dd40017ea0d171bc46d78e47dde3ce793ee31d9d63",
    jsSize: 8925, js: "0e0c66f50074965a40cbd12f625b0a35963baf41bbd8c201a93e32fddbe2e073" },
  { binarySize: 300694200, binary: "3a06dba71debee8e224a2456767df20081b94478eae5341af05a8ba5f132885f",
    jsSize: 9290, js: "f9b71b1aa583ce0044f5b064997068db96696706e1922eff0dd071e25d9e6004" },
];

// From the Runner's lockfile-verified @openai/codex@0.177.4-linux-x64 package.
const bwrap = { size: 492984, sha256: "512b7d47b27de10e13e86525a03d43c1a85422021b013bb15dc6384ae51f6425" };
const trustedExecutables = new Map<string, string>();
const identity = (s: BigIntStats) => [s.dev, s.ino, s.size, s.ctimeNs, s.mtimeNs].join(":");

async function matchesExecutable(path: string, size: number, expected: string): Promise<boolean> {
  const file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW);
  try {
    const before = await file.stat({ bigint: true });
    if (!before.isFile() || before.size !== BigInt(size) || !(before.mode & 0o111n)) return false;
    const key = identity(before) + ":" + expected;
    if (trustedExecutables.get(path) === key) return true;
    const hash = createHash("sha256");
    const buffer = Buffer.allocUnsafe(Math.min(size, 256 * 1024));
    for (let offset = 0; offset < size;) {
      const { bytesRead } = await file.read(buffer, 0, Math.min(buffer.length, size - offset), offset);
      if (!bytesRead) return false;
      hash.update(buffer.subarray(0, bytesRead));
      offset += bytesRead;
    }
    if (hash.digest("hex") !== expected || identity(await file.stat({ bigint: true })) !== identity(before)
      || identity(await lstat(path, { bigint: true })) !== identity(before)) return false;
    if (trustedExecutables.size >= 32) trustedExecutables.clear();
    trustedExecutables.set(path, key);
    return true;
  } finally { await file.close(); }
}

async function supportedCodex(command: string): Promise<boolean> {
  if (!isAbsolute(command)) return false;
  const path = await realpath(command);
  const stat = await lstat(path);
  const binary = supported.find(pin => pin.binarySize === stat.size);
  if (binary) return matchesExecutable(path, binary.binarySize, binary.binary);
  const wrapper = supported.find(pin => pin.jsSize === stat.size);
  if (!wrapper || basename(path) !== "codex.js" || !(await matchesExecutable(path, wrapper.jsSize, wrapper.js))) return false;
  // Reuse the same npm package ownership and native resource resolution as
  // the default permission profile, including normalized managed npm installs.
  const vendor = codexExecutableReadOnlyRoots({}, command).find(root => basename(root) === "vendor");
  return vendor !== undefined && matchesExecutable(join(vendor, "x86_64-unknown-linux-musl/bin/codex"), wrapper.binarySize, wrapper.binary);
}

const unsafe = () => new Error("runner_codex_sandbox_helper_invalid: restore the verified LD release or move the workspace outside the Paperclip installation");
function within(parent: string, path: string): boolean {
  const rest = relative(parent, path);
  return !isAbsolute(rest) && rest !== ".." && !rest.startsWith(".." + sep);
}

/** The provider looks up bwrap again by name. Protect the lookup, the bytes
 * and its ancestors; never add arbitrary vendor tools to its credentialed PATH. */
export async function verifyCodexSandboxToolDirectory(directory: string, writableRoots: string[]): Promise<void> {
  const uid = process.geteuid!();
  const path = join(directory, "bwrap");
  for (const root of writableRoots) {
    // Walk missing trailing components via their nearest existing parent as
    // writable roots can include a not-yet-created Git metadata directory.
    let current = root;
    for (;;) {
      try {
        const known = await realpath(current);
        if (within(join(known, relative(current, root)), path)) throw unsafe();
        break;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT" || dirname(current) === current) throw error;
        current = dirname(current);
      }
    }
  }
  for (let current = directory; ; current = dirname(current)) {
    const st = await lstat(current);
    // A root-owned sticky ancestor (e.g. /tmp) cannot replace a private,
    // correctly owned direct child. The dedicated PATH entry is never shared.
    const stickyAncestor = current !== directory && st.uid === 0 && (st.mode & 0o1000) !== 0;
    if (!st.isDirectory() || (st.uid !== 0 && st.uid !== uid) || ((st.mode & 0o022) !== 0 && !stickyAncestor)) throw unsafe();
    if (current === dirname(current)) break;
  }
  const names = await readdir(directory);
  const entry = await lstat(path);
  if (names.length !== 1 || names[0] !== "bwrap" || !entry.isFile() || entry.nlink !== 1
    || (entry.uid !== 0 && entry.uid !== uid) || (entry.mode & 0o7022) !== 0
    || !(await matchesExecutable(path, bwrap.size, bwrap.sha256))) throw unsafe();
}

let bookworm: Promise<boolean> | undefined;
let systemBwrap: { key: string; needsHelper: Promise<boolean> } | undefined;

async function administratorExecutable(path: string, lookupDirectory: string): Promise<boolean> {
  const file = await lstat(path);
  if (!file.isFile() || file.uid !== 0 || (file.mode & 0o022)
    || !(await access(path, constants.X_OK).then(() => true, () => false))) return false;
  for (const start of new Set([dirname(path), lookupDirectory])) {
    for (let current = start; ; current = dirname(current)) {
      const parent = await lstat(current);
      if (!parent.isDirectory() || parent.uid !== 0 || (parent.mode & 0o022)) return false;
      if (dirname(current) === current) break;
    }
  }
  return true;
}

async function reachesDistroBwrap(searchPath: string | undefined, writableRoots: string[], releaseDirectory: string): Promise<boolean> {
  for (const dir of new Set(searchPath?.split(delimiter).filter(isAbsolute))) {
    if (dir === releaseDirectory) return true; // Revalidate an already projected entry.
    const candidate = await realpath(join(dir, "bwrap")).catch(() => undefined);
    if (!candidate) continue;
    if (candidate === "/usr/bin/bwrap") return true;
    // An administrator may already have provisioned another helper. Respect
    // it only if neither the candidate nor its lookup chain is user-writable.
    // The untrusted candidate is never invoked for discovery.
    if (!writableRoots.some(root => within(root, candidate) || within(root, dir))
      && await administratorExecutable(candidate, dir)) return false;
  }
  return false;
}

// Probe only the distro-owned executable, never a command from the agent's
// PATH. Missing bwrap already uses Codex's native bundled fallback.
async function usesLegacyDistroBwrap(): Promise<boolean> {
  const path = "/usr/bin/bwrap";
  const stat = await lstat(path, { bigint: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return undefined;
    throw error;
  });
  if (!stat || !stat.isFile() || stat.uid !== 0n || (stat.mode & 0o022n) !== 0n) return false;
  if (!(await administratorExecutable(path, dirname(path)))) return false;
  const key = identity(stat);
  if (systemBwrap?.key !== key) {
    const needsHelper = promisify(execFile)(path, ["--help"], {
      env: { LANG: "C" }, timeout: 3000, maxBuffer: 65536, encoding: "utf8",
    }).then(({ stdout, stderr }) => {
      const help = stdout + stderr;
      return help.includes("--perms") && help.includes("--as-pid-1") && !help.includes("--argv0");
    });
    systemBwrap = { key, needsHelper };
  }
  return systemBwrap.needsHelper;
}

export async function applyBookwormCodexSandboxTool(environment: NodeJS.ProcessEnv, outputRoot: string,
  command: string, writableRoots: string[]): Promise<void> {
  if (process.platform !== "linux" || process.arch !== "x64" || basename(outputRoot) !== "paperclip-runner"
    || basename(dirname(outputRoot)) !== "vendor" || basename(dirname(dirname(outputRoot))) !== "dist") return;
  bookworm ??= readFile("/etc/os-release", "utf8").then(release =>
    /^ID=(?:debian|"debian")$/m.test(release) && /^VERSION_ID=(?:12|"12")$/m.test(release), () => false);
  const directory = join(outputRoot, "bin", "ld-bookworm-x64", "codex-sandbox-tools");
  if (!(await bookworm) || !(await reachesDistroBwrap(environment.PATH, writableRoots, directory))
    || !(await usesLegacyDistroBwrap()) || !(await supportedCodex(command))) return;
  try {
    await verifyCodexSandboxToolDirectory(directory, writableRoots);
  } catch (cause) {
    throw new Error("runner_codex_sandbox_helper_invalid: restore Paperclip's managed npm optional dependencies and reinstall the verified LD release; keep its installation outside writable workspaces", { cause });
  }
  if (environment.PATH !== directory && !environment.PATH?.startsWith(directory + delimiter)) {
    environment.PATH = environment.PATH ? directory + delimiter + environment.PATH : directory;
  }
}

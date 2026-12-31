import { chmod, lstat, mkdir, readFile, readlink, rename, rm, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { parse, stringify } from "smol-toml";
import type { ProviderObservabilityLaunch } from "./agent-observability.js";
import { redactDiagnosticText } from "./command-redaction.js";

// Leave room under Windows MAX_PATH for SQLite database and journal suffixes.
// Codex can fail opening the database even when Node can create the directory.
const WINDOWS_HOME_BUDGET = 220;

export async function resolveAcpxCodexObservabilityHome(
  home: string, agentId: string, compatibilityKey: string, platform = process.platform,
): Promise<string> {
  const legacy = path.join(home, "paperclip-observability", agentId, compatibilityKey);
  if (platform !== "win32" || legacy.length <= WINDOWS_HOME_BUDGET) return legacy;
  // Never move or silently abandon state prepared by an earlier release.
  try {
    await lstat(legacy);
    return legacy;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  const id = createHash("sha256").update(JSON.stringify([agentId, compatibilityKey])).digest("hex").slice(0, 32);
  return path.join(home, ".pc-otel", id);
}

export function codexSqliteStartupDiagnostic(home: string | undefined, evidence: unknown[]): string | null {
  const text = evidence.filter(value => typeof value === "string").join("\n");
  if (!/failed to initialize sqlite state runtime\b/i.test(text)) return null;
  // codex-acp bounds app-server stderr. Use the actual launch path and closed
  // advice instead of quoting a possibly truncated, credential-bearing error.
  const location = home ? `CODEX_HOME=${redactDiagnosticText(home).replace(/[\x00-\x1f\x7f]/g, "?")}。` : "";
  const reason = /database is locked|SQLITE_BUSY|SQLITE_LOCKED/i.test(text) ? "数据库被占用，请等待写入完成。"
    : /permission denied|read-only|readonly database/i.test(text) ? "请检查服务账户是否有写权限。"
    : /no space left|database or disk is full/i.test(text) ? "请检查可用磁盘空间。"
    : /unable to open database file/i.test(text) ? "无法打开数据库文件，请检查写权限和路径长度。"
    : "请检查服务账户的写权限、可用空间和文件占用。";
  return `Codex SQLite 状态库初始化失败。${location}${reason}` +
    "若配置了 sqlite_home，请检查该目录。Windows 路径过长时请缩短根目录。" +
    "若目录仍在，可用相同的 CODEX_HOME 运行 codex doctor --summary。排除问题后手动重试，请勿删除状态库。";
}

/** ACPX starts app-server: its config must be private to this settings snapshot.
 * Conversation files stay in the stable managed home; no export config is
 * written there or included in the logical session fingerprint.
 */
export async function prepareAcpxCodexObservabilityHome(home: string, launch: ProviderObservabilityLaunch, agentId: string): Promise<string> {
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(agentId) || !/^[A-Za-z0-9_-]{1,128}$/.test(launch.compatibilityKey) || launch.kind !== "codex" || !launch.otelConfig) {
    throw new Error("Invalid Codex observability launch");
  }
  // Subscription agents share the company home and compatibility key, but
  // their resource attributes differ. Never let their configs share a file.
  const target = await resolveAcpxCodexObservabilityHome(home, agentId, launch.compatibilityKey);
  const owner = path.dirname(target);
  const parent = path.dirname(owner);
  await mkdir(target, { recursive: true, mode: 0o700 });
  // The compact layout has one less level. Never chmod the source home.
  if (path.relative(home, parent)) await chmod(parent, 0o700);
  await chmod(owner, 0o700); await chmod(target, 0o700);
  async function atomicFile(name: string, contents: string | Buffer) {
    const temporary = path.join(target, `.${name}-${randomUUID()}.tmp`);
    try {
      await writeFile(temporary, contents, { flag: "wx", mode: 0o600 });
      await rename(temporary, path.join(target, name));
      await chmod(path.join(target, name), 0o600);
    } finally { await rm(temporary, { force: true }); }
  }
  // Preserve the existing managed credential link. Codex refreshes this file
  // in place; a launch-owned copy would lose the rotated token on preparation.
  const authLink = path.join(target, "auth.json");
  const temporaryAuthLink = path.join(target, `.auth-${randomUUID()}.tmp`);
  try {
    await symlink(path.join(home, "auth.json"), temporaryAuthLink, "file");
    await rename(temporaryAuthLink, authLink);
  } finally { await rm(temporaryAuthLink, { force: true }); }
  for (const name of ["config.json", "instructions.md"]) {
    try { await atomicFile(name, await readFile(path.join(home, name))); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  }
  for (const name of ["sessions", "archived_sessions", "skills"]) {
    const source = path.join(home, name);
    await mkdir(source, { recursive: true });
    const link = path.join(target, name);
    try { await symlink(source, link, "dir"); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST" || await readlink(link) !== source) throw error;
    }
  }
  const source = await readFile(path.join(home, "config.toml"), "utf8").catch(error => {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return ""; throw error;
  });
  const current = parse(source);
  const features = current.features && typeof current.features === "object" && !Array.isArray(current.features) ? current.features : {};
  await atomicFile("config.toml", stringify({ ...current, otel: launch.otelConfig, features: { ...features, shell_snapshot: false } }));
  return target;
}

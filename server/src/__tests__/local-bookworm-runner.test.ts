import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as fs from "node:fs";

const io = vi.hoisted(() => ({ access: vi.fn(), stat: vi.fn(), statSync: vi.fn(), readFile: vi.fn(), execFile: vi.fn(), digest: vi.fn() }));
vi.mock("node:fs/promises", () => ({ access: io.access, stat: io.stat, readFile: io.readFile }));
vi.mock("node:fs", async original => ({ ...await original<typeof import("node:fs")>(), statSync: io.statSync }));
vi.mock("node:child_process", () => ({ execFile: io.execFile }));
vi.mock("node:crypto", () => ({ createHash: () => ({ update: () => ({ digest: io.digest }) }) }));
import { BOOKWORM_RUNNER_SHA256, bookwormRunnerCandidate, bookwormRunnerQualificationCurrent, qualifyBookwormRunner } from "../lib/local-bookworm-runner.js";

const target = { platform: "linux", architecture: "x64", libc: "glibc", glibcVersion: "2.36" };
const file = { isFile: () => true, dev: 1n, ino: 2n, size: 300n, mtimeNs: 4n, ctimeNs: 5n, mode: 0o100755n };
const metadata = {
  schema: "paperclip-runner/runnerd-build-metadata/v1", binaryName: "paperclip-runnerd", packageName: "@paperclipai/paperclip-runner",
  binaryContractVersion: 2, nativeExecutionVersion: 1, harnessDriverVersion: 1,
  prp: { name: "paperclip.runner", minimumVersion: 1, maximumVersion: 2 },
  prpTransportModes: ["dial_ws_loopback"], durableSessionCapabilities: ["unlimited_runtime", "connection_lease_renewal"],
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("PAPERCLIP_RUNNER_BINARY", undefined);
  io.access.mockResolvedValue(undefined); io.stat.mockResolvedValue(file); io.statSync.mockReturnValue(file);
  io.readFile.mockResolvedValue(Buffer.from("fixture")); io.digest.mockReturnValue(BOOKWORM_RUNNER_SHA256);
  io.execFile.mockImplementation((_binary, _args, _options, callback) => callback(null, JSON.stringify(metadata)));
});
afterEach(() => vi.unstubAllEnvs());

describe("local Bookworm native qualification (mocked artifact IO)", () => {
  it("requires pinned bytes and an actual bounded native metadata execution", async () => {
    const qualified = await qualifyBookwormRunner(target);
    expect(qualified?.path).toBe(bookwormRunnerCandidate(target));
    expect(io.execFile).toHaveBeenCalledExactlyOnceWith(qualified?.path, ["--build-metadata"], {
      encoding: "utf8", timeout: 2_000, killSignal: "SIGKILL", maxBuffer: 16 * 1024, env: {},
    }, expect.any(Function));
    for (let index = 0; index < 10; index++) expect(bookwormRunnerQualificationCurrent(qualified)).toBe(true);
    expect(io.execFile).toHaveBeenCalledOnce();
    expect(io.readFile).toHaveBeenCalledOnce();
  });

  it.each([
    { architecture: "arm64" }, { platform: "darwin" }, { libc: "musl" }, { libc: "unknown" },
    { glibcVersion: "2.33" }, { glibcVersion: "2.39" }, { glibcVersion: "invalid" },
  ])("does not qualify an unsupported target %j", async patch => {
    expect(await qualifyBookwormRunner({ ...target, ...patch })).toBeUndefined();
    expect(io.execFile).not.toHaveBeenCalled();
  });

  it("rejects an unverified usable override without trying the packaged fallback", async () => {
    io.digest.mockReturnValue("not-the-release-digest");
    expect(await qualifyBookwormRunner(target, "/configured/runner")).toBeUndefined();
    expect(io.readFile).toHaveBeenCalledExactlyOnceWith("/configured/runner");
    expect(io.execFile).not.toHaveBeenCalled();
  });

  it("accepts the verified existing override and invalidates changes", async () => {
    vi.stubEnv("PAPERCLIP_RUNNER_BINARY", "/configured/runner");
    const qualified = await qualifyBookwormRunner(target);
    expect(qualified?.path).toBe("/configured/runner");
    expect(bookwormRunnerQualificationCurrent(qualified)).toBe(true);
    io.statSync.mockReturnValue({ ...file, mode: 0o100644n });
    expect(bookwormRunnerQualificationCurrent(qualified)).toBe(false);
    io.statSync.mockReturnValue(file);
    vi.stubEnv("PAPERCLIP_RUNNER_BINARY", "/changed/runner");
    expect(bookwormRunnerQualificationCurrent(qualified)).toBe(false);
  });

  it("invalidates a packaged fallback when an override becomes usable", async () => {
    vi.stubEnv("PAPERCLIP_RUNNER_BINARY", "/configured/missing-runner");
    io.access.mockRejectedValueOnce(new Error("ENOENT"));
    const qualified = await qualifyBookwormRunner(target);
    expect(qualified?.path).toBe(bookwormRunnerCandidate(target));
    const check = vi.spyOn(fs, "accessSync").mockImplementation(() => { throw new Error("ENOENT"); });
    expect(bookwormRunnerQualificationCurrent(qualified)).toBe(true);
    check.mockImplementation(() => {});
    expect(bookwormRunnerQualificationCurrent(qualified)).toBe(false);
    check.mockRestore();
  });

  it.each(["schema", "binaryName", "packageName", "binaryContractVersion", "nativeExecutionVersion", "harnessDriverVersion", "prp", "prpTransportModes", "durableSessionCapabilities"])("rejects missing capability %s", async field => {
    const incomplete = { ...metadata } as Record<string, unknown>;
    delete incomplete[field];
    io.execFile.mockImplementation((_binary, _args, _options, callback) => callback(null, JSON.stringify(incomplete)));
    expect(await qualifyBookwormRunner(target)).toBeUndefined();
  });

  it.each(["missing", "loader failure", "malformed metadata", "changed during probe", "relative override"])("fails closed: %s", async failure => {
    if (failure === "missing") io.access.mockRejectedValue(new Error("ENOENT"));
    if (failure === "loader failure") io.execFile.mockImplementation((_binary, _args, _options, callback) => callback(new Error("GLIBC unavailable")));
    if (failure === "malformed metadata") io.execFile.mockImplementation((_binary, _args, _options, callback) => callback(null, "broken"));
    if (failure === "changed during probe") io.stat.mockResolvedValueOnce(file).mockResolvedValueOnce({ ...file, ino: 9n });
    expect(await qualifyBookwormRunner(target, failure === "relative override" ? "relative/runner" : undefined)).toBeUndefined();
  });
});

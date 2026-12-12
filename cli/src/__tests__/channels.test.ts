import { afterEach, describe, expect, it, vi } from "vitest";
import {
  channelForVersion,
  channelsCommand,
  collectChannelState,
  RELEASE_CHANNELS,
} from "../commands/channels.js";
import type { CommandRunner } from "../commands/install.js";

describe("channels command", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it("reports the deployed branch and commit without checking npm", async () => {
    const sha = "a".repeat(40);
    vi.stubEnv("PAPERCLIP_UPDATE_CHANNEL", "main_ld");
    vi.stubEnv("PAPERCLIP_BUILD_COMMIT", sha);
    const lookup = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      Response.json({ ref: "refs/heads/main_ld", object: { type: "commit", sha } }),
    );
    const output = vi.spyOn(console, "log").mockImplementation(() => {});
    const runner = vi.fn();
    await channelsCommand({ json: true }, runner);
    expect(lookup.mock.calls.map(([url]) => url)).toEqual([
      "https://api.github.com/repos/LastDreamTeam/paperclip_LDVersion/git/ref/heads/main_ld",
    ]);
    expect(JSON.parse(output.mock.calls[0]![0])).toMatchObject({
      current: { channel: "main_ld", commit: sha },
      channels: [{ repository: "LastDreamTeam/paperclip_LDVersion", channel: "main_ld", status: "current", targetSha: sha }],
      instructions: expect.stringContaining("update --check"),
    });
    expect(runner).not.toHaveBeenCalled();
  });

  it("keeps deployment instructions on lookup failure without suggesting upstream installs", async () => {
    vi.stubEnv("PAPERCLIP_UPDATE_CHANNEL", "main_ld");
    vi.stubEnv("PAPERCLIP_BUILD_COMMIT", "b".repeat(40));
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response(null, { status: 403 }));
    const output = vi.spyOn(console, "log").mockImplementation(() => {});
    const runner = vi.fn();
    await channelsCommand({}, runner);
    const text = output.mock.calls.flat().join("\n");
    expect(text).toContain("main_ld");
    expect(text).toContain("github_http_403");
    expect(text).toContain("update --check");
    expect(text).not.toMatch(/npx|ghcr\.io|paperclipai\/paperclip/);
    expect(runner).not.toHaveBeenCalled();
  });

  it("still lists the four registry channels outside a branch deployment", async () => {
    vi.stubEnv("PAPERCLIP_UPDATE_CHANNEL", "");
    const lookup = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("unexpected lookup"));
    const output = vi.spyOn(console, "log").mockImplementation(() => {});
    const runner = vi.fn().mockResolvedValue({ stdout: '"2026.722.0"', stderr: "" });
    await channelsCommand({ json: true }, runner);
    expect(JSON.parse(output.mock.calls[0]![0]).channels).toHaveLength(4);
    expect(runner).toHaveBeenCalledTimes(4);
    expect(lookup).not.toHaveBeenCalled();
  });
});

describe("channelForVersion", () => {
  it("maps published versions to their lane", () => {
    expect(channelForVersion("2026.811.0")).toBe("stable");
    expect(channelForVersion("2026.811.0-beta.0")).toBe("beta");
    expect(channelForVersion("2026.811.0-nightly.0")).toBe("nightly");
    expect(channelForVersion("2026.811.0-canary.3")).toBe("canary");
  });

  it("treats non-CalVer versions as unknown instead of guessing", () => {
    expect(channelForVersion("0.3.1")).toBe("unknown");
    expect(channelForVersion("2026.811.0-rc.1")).toBe("unknown");
    expect(channelForVersion("garbage")).toBe("unknown");
  });
});

describe("collectChannelState", () => {
  const versionsByTag: Record<string, string> = {
    latest: "2026.722.0",
    beta: "2026.811.0-beta.0",
    nightly: "2026.811.0-nightly.0",
    canary: "2026.811.0-canary.3",
  };

  const fakeRunner: CommandRunner = async (_command, args) => {
    const spec = (args ?? []).find((arg) => arg.startsWith("paperclipai@"));
    const tag = spec?.slice("paperclipai@".length) ?? "";
    const version = versionsByTag[tag];
    if (!version) throw new Error(`unexpected dist-tag: ${tag}`);
    return { stdout: JSON.stringify(version), stderr: "" };
  };

  it("resolves every channel's dist-tag from the registry", async () => {
    const state = await collectChannelState(fakeRunner);

    expect(state.map((entry) => entry.channel)).toEqual([
      "stable",
      "beta",
      "nightly",
      "canary",
    ]);
    expect(state.map((entry) => entry.version)).toEqual([
      "2026.722.0",
      "2026.811.0-beta.0",
      "2026.811.0-nightly.0",
      "2026.811.0-canary.3",
    ]);
  });

  it("degrades a single unavailable channel to null without failing the rest", async () => {
    const flakyRunner: CommandRunner = async (command, args, options) => {
      const spec = (args ?? []).find((arg) => arg.startsWith("paperclipai@"));
      if (spec === "paperclipai@nightly") throw new Error("registry timeout");
      return fakeRunner(command, args, options);
    };

    const state = await collectChannelState(flakyRunner);
    const byChannel = Object.fromEntries(state.map((entry) => [entry.channel, entry.version]));

    expect(byChannel.nightly).toBeNull();
    expect(byChannel.stable).toBe("2026.722.0");
    expect(byChannel.beta).toBe("2026.811.0-beta.0");
    expect(byChannel.canary).toBe("2026.811.0-canary.3");
  });

  it("keeps the channel table and dist-tags in sync", () => {
    expect(RELEASE_CHANNELS.map((entry) => entry.distTag)).toEqual([
      "latest",
      "beta",
      "nightly",
      "canary",
    ]);
  });
});

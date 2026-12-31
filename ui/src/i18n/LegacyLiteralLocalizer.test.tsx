// @vitest-environment jsdom

import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";

import { setLocale } from ".";
import { describeError } from "../api/errors";
import {
  translateLegacyLiteral,
  translateUiLiteral,
  useUiLiteralLocale,
  readUiDisplay,
  registerUiDisplay,
} from "./LegacyLiteralLocalizer";

afterEach(async () => setLocale("en"));

describe("static UI literal localization", () => {
  it("translates only the known sibling folder conflict and preserves the API response", async () => {
    const message = "Folder slug already exists under this parent";
    const conflict = { status: 409, body: { error: message } };
    const options = { translate: translateUiLiteral };
    await setLocale("zh-CN");
    expect(describeError(conflict, options).body).toBe("同级文件夹已使用这个标识，请换一个名称。");
    expect(describeError({ status: 409, body: { message } }, options).body).toBe(message);
    expect(describeError({ ...conflict, status: 400 }, options).body).toBe(message);
    expect(conflict.body.error).toBe(message);
    await setLocale("en");
    expect(describeError(conflict, options).body).toBe(message);
  });

  it("translates built-in request failures without changing a server's diagnostic text", async () => {
    await setLocale("zh-CN");
    const settings = { action: translateUiLiteral("load your settings"), translate: translateUiLiteral };
    const denied = describeError({ status: 403, body: { message: "Open" } }, settings);
    expect(denied.title).toBe("无法加载你的设置");
    expect(denied.body).toBe("Open");
    expect(describeError({ status: 401 }, settings).body).toBe("登录会话已结束，请重新登录。");
  });
  it("localizes the display read while preserving raw metadata and same-named user content", async () => {
    const option = registerUiDisplay({ value: "Custom", label: "Custom" }, ["label"]);
    const task = { value: "Custom", label: "Custom" };
    await setLocale("zh-CN");
    expect(readUiDisplay(option, "label")).toBe("自定义");
    expect(readUiDisplay(option, "value")).toBe("Custom");
    expect(readUiDisplay(task, "label")).toBe("Custom");
    expect(JSON.stringify(option)).toBe(JSON.stringify(task));
    await setLocale("en");
    expect(readUiDisplay(option, "label")).toBe("Custom");
    option.label = "Delete";
    await setLocale("zh-CN");
    expect(readUiDisplay(option, "label")).toBe("Delete");
  });

  it("localizes built-in feedback without translating names or diagnostics supplied as values", async () => {
    const message = "This record was updated by another user or agent. Reload the latest version before editing again.";
    await setLocale("zh-CN");
    const providers = ["Composio", "Arcade"].join(translateUiLiteral(" or "));
    expect(translateUiLiteral("Connect through {{value1}}.", [providers])).toBe("通过 Composio 或 Arcade 连接。");
    expect(translateUiLiteral(message)).toMatch(/[\u4e00-\u9fff]/);
    expect(translateUiLiteral("Project: {{value1}}", ["History"])).toContain("History");
    expect(translateUiLiteral("Assignee: {{value1}}", ["Waiting"])).toContain("Waiting");
    expect(translateUiLiteral("Uploading part {{value1}} of {{value2}} — {{value3}} of {{value4}} uploaded.",
      ["1", "3", "4 MB", "12 MB"])).toContain("4 MB");
    await setLocale("en");
    expect(translateUiLiteral(message)).toBe(message);
  });

  it("preserves technical vocabulary, filenames and CLI arguments", async () => {
    await setLocale("zh-CN");
    for (const word of ["Harness / Runtime", "AGENTS.md", "ANTHROPIC_API_KEY", "pnpm install && pnpm dev"]) {
      expect(translateUiLiteral(word)).toBe(word);
    }
    expect(translateUiLiteral("Hermes harness")).toBe("Hermes Harness");
    expect(translateUiLiteral("Runtime logs")).toBe("Runtime 日志");
  });
  it("drops a marked English plural suffix only when a Chinese translation exists", async () => {
    const source = "{{value1}} imported agent{{value2}} paused and will not run.";
    await setLocale("zh-CN");
    expect(translateUiLiteral(source, ["2", "s"], [2])).toBe("2 个导入的智能体处于暂停状态，不会运行。");
    expect(translateUiLiteral("Test widget{{value1}}", ["s"], [1])).toBe("Test widgets");
    await setLocale("en");
    expect(translateUiLiteral(source, ["2", "s"], [2])).toBe("2 imported agents paused and will not run.");
  });

  it("translates exact literals and preserves dynamic template values", () => {
    expect(translateLegacyLiteral("Advanced Permissions")).toBe("高级权限");
    expect(translateLegacyLiteral("Acting on behalf of Alice")).toBeNull();
    expect(translateLegacyLiteral("收藏 Chief of staff")).toBeNull();
  });

  it("only translates in the Chinese locale", async () => {
    await setLocale("zh-CN");
    expect(translateUiLiteral("Delete")).toBe("删除");
    const name = " Delete  &amp; {{value2}} $& ";
    expect(translateUiLiteral("Acting on behalf of {{value1}}", [name])).toBe("代表 " + name + " 行事");
    expect(translateUiLiteral("Redirecting…")).toBe("正在重定向...");
    expect(translateUiLiteral(" Delete ")).toBe(" 删除 ");
    expect(translateUiLiteral("A user-authored name")).toBe("A user-authored name");

    await setLocale("en");
    expect(translateUiLiteral("Delete")).toBe("Delete");
    expect(translateUiLiteral("Acting on behalf of {{value1}}", [name])).toBe("Acting on behalf of " + name);
  });

  it("uses product context for ambiguous UI terms", async () => {
    await setLocale("zh-CN");
    expect(translateUiLiteral("Disabled")).toBe("未启用");
    expect(translateUiLiteral("New secret")).toBe("新建密钥");
    expect(translateUiLiteral("Choose zip")).toBe("选择 ZIP 包");
    expect(translateUiLiteral("Alpha")).toBe("测试版");
  });

  it("updates literals without resetting component state", async () => {
    const container = document.createElement("div");
    const root = createRoot(container);

    function Harness() {
      useUiLiteralLocale();
      const [value, setValue] = useState("unsaved");
      return (
        <button onClick={() => setValue("edited")}>
          {translateUiLiteral("Delete")}: {value}
        </button>
      );
    }

    await act(async () => root.render(<Harness />));
    await act(async () => container.querySelector("button")?.click());
    await act(async () => setLocale("zh-CN"));

    expect(container.textContent).toBe("删除: edited");
    await act(async () => root.unmount());
  });
});

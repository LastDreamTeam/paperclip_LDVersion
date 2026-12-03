// @vitest-environment jsdom

import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";

import { setLocale } from ".";
import {
  translateLegacyLiteral,
  translateUiLiteral,
  useUiLiteralLocale,
} from "./LegacyLiteralLocalizer";

afterEach(async () => setLocale("en"));

describe("static UI literal localization", () => {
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

import { describe, expect, it } from "vitest";

import { staticUiLocalization } from "./vite-static-i18n";

describe("staticUiLocalization", () => {
  it("wraps static UI copy without touching dynamic user data", async () => {
    const plugin = staticUiLocalization();
    const source = `
      export function Card({ company }) {
        return <section title="Company settings"><h1>Welcome</h1><p>{company.name}</p></section>;
      }
    `;
    const transform = plugin.transform;
    if (!transform) throw new Error("transform hook missing");
    const handler = typeof transform === "function" ? transform : transform.handler;
    const result = await handler.call({} as never, source, "/repo/ui/src/Card.tsx", {} as never);
    const code = typeof result === "string" ? result : result?.code;

    expect(code).toContain('__paperclipTranslateUiLiteral("Company settings")');
    expect(code).toContain('__paperclipTranslateUiLiteral("Welcome")');
    expect(code).toContain("__paperclipUseUiLiteralLocale();");
    expect(code).toContain("{company.name}");
    expect(code).not.toContain("__paperclipTranslateUiLiteral(company.name)");
  });

  it("does not translate state or adapter identifiers used by rendered conditions", async () => {
    const plugin = staticUiLocalization();
    const source = `
      export function Wizard({ missionPath, adapterType }) {
        return <section>
          {missionPath === "questionnaire" && <p>Answer a few questions</p>}
          {missionPath === "direct" ? <p>Type it directly</p> : null}
          {adapterType === "codex_local" ? "Codex is ready" : "Choose an adapter"}
        </section>;
      }
    `;
    const transform = plugin.transform;
    if (!transform) throw new Error("transform hook missing");
    const handler = typeof transform === "function" ? transform : transform.handler;
    const result = await handler.call({} as never, source, "/repo/ui/src/Wizard.tsx", {} as never);
    const code = typeof result === "string" ? result : result?.code;

    expect(code).toContain('missionPath === "questionnaire"');
    expect(code).toContain('missionPath === "direct"');
    expect(code).toContain('adapterType === "codex_local"');
    expect(code).not.toContain('__paperclipTranslateUiLiteral("questionnaire")');
    expect(code).not.toContain('__paperclipTranslateUiLiteral("direct")');
    expect(code).not.toContain('__paperclipTranslateUiLiteral("codex_local")');
    expect(code).toContain('__paperclipTranslateUiLiteral("Answer a few questions")');
    expect(code).toContain('__paperclipTranslateUiLiteral("Type it directly")');
    expect(code).toContain('__paperclipTranslateUiLiteral("Codex is ready")');
    expect(code).toContain('__paperclipTranslateUiLiteral("Choose an adapter")');
  });

  it("decodes JSX character references before handing text to the helper", async () => {
    const plugin = staticUiLocalization();
    const source = `
      export function Footer() {
        return <footer title="Tom &amp; Jerry&#39;s &quot;den&quot;">
          Save &amp; exit &rarr; next &#x2014; done&hellip; &bogus;
        </footer>;
      }
    `;
    const transform = plugin.transform;
    if (!transform) throw new Error("transform hook missing");
    const handler = typeof transform === "function" ? transform : transform.handler;
    const result = await handler.call({} as never, source, "/repo/ui/src/Footer.tsx", {} as never);
    const code = typeof result === "string" ? result : result?.code;

    expect(code).toContain(`__paperclipTranslateUiLiteral(${JSON.stringify(`Tom & Jerry's "den"`)})`);
    expect(code).toContain(`__paperclipTranslateUiLiteral(${JSON.stringify("Save & exit \u2192 next \u2014 done\u2026 &bogus;")})`);
    expect(code).not.toContain("&amp;");
  });

  it("keeps option keys and values intact and marks only literal display fields", async () => {
    const plugin = staticUiLocalization();
    const source = `
      export function Tabs() {
        const items = [{ value: "runs", label: "Recent Runs" }];
        return <div>{items.map(item => <button key={item.value} onClick={() => save(item.value)}>{item.label}</button>)}</div>;
      }
    `;
    const transform = plugin.transform;
    if (!transform) throw new Error("transform hook missing");
    const handler = typeof transform === "function" ? transform : transform.handler;
    const result = await handler.call({} as never, source, "/repo/ui/src/Tabs.tsx", {} as never);

    const code = typeof result === "string" ? result : result?.code;
    expect(code).toContain('__paperclipRegisterDisplay({ value: "runs", label: "Recent Runs" }, ["label"])');
    expect(code).toContain('__paperclipReadDisplay((item), "label")');
    expect(code).toContain('key={item.value}');
    expect(code).toContain('save(item.value)');
  });

  it("registers display maps and translates extended UI props while preserving API payloads", async () => {
    const transform = staticUiLocalization().transform!;
    const handler = typeof transform === "function" ? transform : transform.handler;
    const source = 'const STATUS_LABELS = { ok: "Ready" }; function Row({status, title}) { const data = { id: status, title, secret: "Ready" }; return <Picker searchPlaceholder="Search members…" itemId="Ready">{STATUS_LABELS[status]}{title}</Picker> }';
    const result = await handler.call({} as never, source, "/repo/ui/src/Row.tsx", {} as never);
    const code = typeof result === "string" ? result : result?.code;
    expect(code).toContain('__paperclipRegisterDisplay({ ok: "Ready" }, ["ok"])');
    expect(code).toContain('__paperclipReadDisplay((STATUS_LABELS), status)');
    expect(code).toContain('searchPlaceholder={__paperclipTranslateUiLiteral("Search members…")}');
    expect(code).toContain('itemId="Ready"');
    expect(code).toContain('const data = { id: status, title, secret: "Ready" }');
  });

  it("passes a source template and opaque interpolations separately", async () => {
    const transform = staticUiLocalization().transform!;
    const handler = typeof transform === "function" ? transform : transform.handler;
    const source = 'const Label = ({name}) => <p>{`Acting on behalf of ${name}`}</p>;';
    const result = await handler.call({} as never, source, "/repo/ui/src/Label.tsx", {} as never);
    const code = typeof result === "string" ? result : result?.code;
    expect(code).toContain('__paperclipTranslateUiLiteral("Acting on behalf of {{value1}}", [`${(name)}`])');
    expect(code).toContain("__paperclipUseUiLiteralLocale(), <p>");
  });

  it("translates textarea prompts but leaves draft content, nested examples and opt-outs intact", async () => {
    const transform = staticUiLocalization().transform!;
    const handler = typeof transform === "function" ? transform : transform.handler;
    const source = `export function Editor() { return <>
      <Textarea placeholder="What is this profile for?" value="Waiting" />
      <textarea aria-label="Note" defaultValue="Save">Delete</textarea>
      <textarea data-i18n-skip placeholder="Keep this" />
      <code><Textarea placeholder="Example" /></code>
    </> }`;
    const result = await handler.call({} as never, source, "/repo/ui/src/Editor.tsx", {} as never);
    const code = typeof result === "string" ? result : result?.code;
    expect(code).toContain('placeholder={__paperclipTranslateUiLiteral("What is this profile for?")} value="Waiting"');
    expect(code).toContain('aria-label={__paperclipTranslateUiLiteral("Note")} defaultValue="Save">Delete</textarea>');
    expect(code).toContain('data-i18n-skip placeholder="Keep this"');
    expect(code).toContain('<code><Textarea placeholder="Example" /></code>');
  });

  it("preserves code, editor contents and prompt defaults", async () => {
    const transform = staticUiLocalization().transform!;
    const handler = typeof transform === "function" ? transform : transform.handler;
    const source = '"use client"; export function Editor() { "use strict"; window.prompt("Enter name", "Delete"); return <div><code>Delete</code><textarea>Save</textarea><div data-i18n-skip>Open</div></div> }';
    const result = await handler.call({} as never, source, "/repo/ui/src/Editor.tsx", {} as never);
    const code = typeof result === "string" ? result : result?.code;
    expect(code).toMatch(/^"use client";/);
    expect(code).toContain('"use strict";\n__paperclipUseUiLiteralLocale();');
    expect(code).toContain('window.prompt(__paperclipTranslateUiLiteral("Enter name"), "Delete")');
    expect(code).toContain("<code>Delete</code><textarea>Save</textarea><div data-i18n-skip>Open</div>");
  });
  it("localizes toast copy without touching identifiers or user text", async () => {
    const transform = staticUiLocalization().transform!;
    const handler = typeof transform === "function" ? transform : transform.handler;
    const source = 'function notify(title) { pushToast({ title: "Account disconnected", body: title, tone: "warn", id: "Account disconnected" }); }';
    const result = await handler.call({} as never, source, "/repo/ui/src/toast.ts", {} as never);
    const code = typeof result === "string" ? result : result?.code;
    expect(code).toContain('title: __paperclipTranslateUiLiteral("Account disconnected")');
    expect(code).toContain('body: title, tone: "warn", id: "Account disconnected"');
  });

  it("marks only literal English plural suffixes for omission", async () => {
    const transform = staticUiLocalization().transform!;
    const handler = typeof transform === "function" ? transform : transform.handler;
    const source = 'export const Card = ({ count, name }) => <p>{`${count} agent${count === 1 ? "" : "s"}: ${name}`}</p>';
    const result = await handler.call({} as never, source, "/repo/ui/src/Card.tsx", {} as never);
    expect(typeof result === "string" ? result : result?.code).toContain('], [2])');
  });

  it("covers empty-state actions and local display constants but not strings reused by the API", async () => {
    const transform = staticUiLocalization().transform!;
    const handler = typeof transform === "function" ? transform : transform.handler;
    const source = `
      function Page({hasItems, title}) {
        const buttonLabel = hasItems ? "Clear filters" : title;
        const modeLabel = "Internal mode";
        const rawLabel = "Raw content";
        return <><span>{buttonLabel}</span><button onClick={() => persist(modeLabel)}>{modeLabel}</button>
          <code>{rawLabel}</code><EmptyState action="New Task" /></>;
      }`;
    const result = await handler.call({} as never, source, "/repo/ui/src/Page.tsx", {} as never);
    const code = typeof result === "string" ? result : result?.code;
    expect(code).toContain('hasItems ? __paperclipTranslateUiLiteral("Clear filters") : title');
    expect(code).toContain('action={__paperclipTranslateUiLiteral("New Task")}');
    expect(code).toContain('const modeLabel = "Internal mode"');
    expect(code).toContain('const rawLabel = "Raw content"');
  });

  it("translates optional option reads and display branches, preserving identifiers and command text", async () => {
    const transform = staticUiLocalization().transform!;
    const handler = typeof transform === "function" ? transform : transform.handler;
    const source = `
      function statusLabel(value) { return value ? value.name : "Waiting"; }
      function slashCommandLabel() { return "Waiting"; }
      function connectionTypeLabel() { return "Organization"; }
      function webhookUrlWarningReason() { return "loopback"; }
      function payload() { return "Waiting"; }
      function report(error) { setUploadError(error.message ?? "Upload failed"); }
      function Header({ items, key }) {
        return <p>{items.find(item => item.key === key)?.label ?? "No grouping"}</p>;
      }`;
    const result = await handler.call({} as never, source, "/repo/ui/src/Header.tsx", {} as never);
    const code = typeof result === "string" ? result : result?.code;
    expect(code).toContain('value.name : __paperclipTranslateUiLiteral("Waiting")');
    expect(code).toContain('function slashCommandLabel() { return "Waiting"; }');
    expect(code).toContain('setUploadError(error.message ?? __paperclipTranslateUiLiteral("Upload failed"))');
    expect(code).toContain('function connectionTypeLabel() { return "Organization"; }');
    expect(code).toContain('function webhookUrlWarningReason() { return "loopback"; }');
    expect(code).toContain('function payload() { return "Waiting"; }');
    expect(code).toContain('__paperclipReadDisplay((items.find(item => item.key === key)) ?? {}, "label")');
    expect(String(code).match(/items\.find/g)).toHaveLength(1);
    expect(code).toContain('__paperclipTranslateUiLiteral("No grouping")');
  });
});

# UI localization

The board supports English and Simplified Chinese. The account menu, sign-in
page and onboarding wizard include a language switcher. The browser stores the
selection locally. On first use the board checks the browser's language settings.

New UI copy uses keyed i18next messages in `locales/en.json` and
`locales/zh-CN.json`. The Vite transform also looks up static product copy in
`legacy-zh-CN.json` and its overrides. Interpolations such as user-entered task
titles are inserted after lookup. Explicit translation calls should pass a
source template and a separate list of values.

## Updating copy

Run `node scripts/audit-ui-i18n.mjs` from the repository root to locate source
literals (add `--json` for machine-readable output). Add normal product copy to the
keyed locale files when practical. Otherwise add the English source phrase and
its Chinese translation to `legacy-zh-CN.json`. Put deliberate terminology
corrections in `legacy-zh-CN.overrides.json`; overrides win over generated or
bulk-imported legacy entries.

The build transform covers JSX text, display props and their component defaults,
feedback messages (including static error setters), literal option metadata,
local constants referenced only as display text, and the static branches of
display helpers in `vite-ui-copy.ts`. A
helper that also supplies a protocol discriminator, persisted field or authored
message must keep the canonical value. Translate at its render site only. For a source-defined option or
label dictionary, it records which fields carry product copy. A display read
resolves the current language from that original object. API callbacks, filters
and serialization continue to see its original values. Names, task content,
paths, model IDs and arbitrary server diagnostics may coincide with a UI label.
Keep those values opaque. For metadata from a shared package or labels that are
destructured before rendering, translate the known display field explicitly.

The agent, board and general display catalogs are `agent-display.zh-CN.json`,
`board-display.zh-CN.json` and `display-copy.zh-CN.json`. Additional domain catalogs are
`global-display.zh-CN.json`, `inbox-display.zh-CN.json`,
`settings-display.zh-CN.json` and `work-display.zh-CN.json`.
Preserve established
technical names such as Runtime, Harness, Codex and MCP, and leave commands,
environment-variable names and filenames intact. Translate the surrounding
instructions and human-facing labels. Test the actual component in both languages,
including a user-defined name that happens to match an English option.

Before committing, run from the repository root:

```sh
node scripts/audit-ui-i18n.mjs --check
pnpm --filter @paperclipai/ui typecheck
pnpm --filter @paperclipai/ui build
```

`--check` scans production TypeScript/TSX files, fails on uncovered phrases that
the build transform or an explicit `translateUiLiteral()` call renders, and
verifies that dynamic placeholders are preserved exactly. Its count describes
source phrases. Check production routes for copy supplied by shared definitions,
server status codes or component props as well.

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

The build transform (`ui/vite-static-i18n.ts`) only wraps JSX text, the
translatable JSX attributes, literals rendered directly in JSX expressions, and
user-feedback calls, including the title and body of a toast. Data objects and
parameter defaults can also carry identifiers used for routing and API requests.
Translate their display labels at the rendering site using `t()` or
`translateUiLiteral()`. The audit reports these object properties separately.

Before committing, run from the repository root:

```sh
node scripts/audit-ui-i18n.mjs --check
pnpm --filter @paperclipai/ui typecheck
pnpm --filter @paperclipai/ui build
```

`--check` scans production TypeScript/TSX files, fails on uncovered phrases that
the build transform or an explicit `translateUiLiteral()` call renders, and
verifies that dynamic placeholders are preserved exactly.

# Native release implementation facts

Persistent implementation context for [the native release tools](../README.md)
and their runtime payload. Check the referenced source before reuse; record
verified changes here, not investigation logs or credentials. This file is
reference material, not authorization for deployment or configuration changes.

- LD3 (`5d737029f4e58f24dd94d7fea45140900046ef3d`) selects a verified same-version
  Bookworm daemon for local Dot execution. Its agent-selection platform gate
  still requires glibc 2.39. These are separate code paths.
- Native `search_api` and `call_api` already expose the summary routes. The
  callback supplies the current run identity and uses the normal scope checks;
  a shell network exception is not needed for the revision write.
- Built-in resources reconcile by their stock content hash. Unchanged stock
  skills can update; operator-modified resources must remain intact.
- The native overlay must include every changed runtime module, source map and
  skill catalog hash. Source tests alone do not prove the npm payload contains
  the fix. File manifests and atomic directory exchange provide rollback.

- Release IDs identify the per-install rollback directory. LD7 stages the official server-pinned Linux Codex optional dependency into a helper-only directory. Its rollback record also tracks the derived file, digest and mode.

Source reviewed on 2026-12-03: `agent-runner-selection.ts`,
`native-codex-runner.ts`, `summary-slots.ts`, `built-in-agents.ts`, and `manage.py`.

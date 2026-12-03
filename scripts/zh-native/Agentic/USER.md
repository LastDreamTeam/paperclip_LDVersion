# Native release requirements

Persistent requirements for the release tools and Summarizer payload under
[the native release entry](../README.md). Preserve supported installation,
configuration and rollback contracts. Update this file only with requirements
supported by the repository or an authorized task; it grants no access itself.

- Keep release changes reversible and tied to an exact upstream package version.
- Preserve existing agent identity, selected model, account bindings, history,
  and operator-modified instructions and skills during upgrades.
- Keep summary writes bound to the assigned generation task and its exact scope.
  A blocked or failed generation must stop the header spinner and show a reason.
- Preserve approval and sandbox boundaries. Model execution, production
  activation and provider login require their own authorized environment.

Source: the native installer contract, built-in resource reconciliation and
summary route/service invariants reviewed on 2026-12-03.

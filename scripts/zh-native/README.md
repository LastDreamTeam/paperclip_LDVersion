# Native LD release maintenance

This directory builds and applies versioned overlays to the exact supported
managed npm installation. [UPGRADE.zh-CN.md](UPGRADE.zh-CN.md) is the operator
procedure. A candidate archive is not a published release or deployment approval.

Shared maintenance context is scoped to these release tools and their Summarizer
runtime payload: [requirements](Agentic/USER.md), [implementation facts](Agentic/MEMORY.md),
and [regression procedure](Agentic/DEBUG.md). Read the relevant entry before a
change, verify it against the current source, and update only evidence from that
change. These notes do not replace repository rules or grant production access.

Run the packaging checks with `python3 -B -m unittest discover -s scripts/zh-native`.
Fixtures verify file closure and rollback; they do not establish provider login
or live model compatibility.

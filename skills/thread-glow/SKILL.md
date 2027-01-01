---
name: thread-glow
description: Inspect Thread Glow settings, thread context token counts, regenerate short 1-3 word thread titles, and run or dry-run in-place auto-compaction via the `bb thread-glow` CLI.
---

# Thread Glow

Thread Glow provides configurable completion highlights (with independent sidebar and pane-header colors plus Full row / Logo only / Logo + background sidebar modes), split-pane navigation (including **New thread** buttons), middle-click pane closing, compact short thread titles (word and character limits), and token-threshold auto-compaction. All modules are individually toggleable under **Settings → Installed plugins → Thread Glow**.

**Collapse right panel after last tab closes** hides the thread panel when its last closable tab disappears. Fixed tabs such as Info and Changes do not count. Enabled by default under **Sidebar & Pane Controls**.

## CLI commands

Inspect current settings and per-thread context token usage:

```sh
bb thread-glow status [--all] [--json]
```

Regenerate a thread title using the short-title AI service:

```sh
bb thread-glow title [thread-id] [--json]
```

Evaluate or run `/compact` on a specific thread:

```sh
bb thread-glow compact <thread-id> [--dry-run] [--force] [--json]
```

- `--all` includes child subthreads in `status`.
- `--dry-run` checks filters, threshold, and cooldown without sending `/compact`.
- `--force` ignores the per-thread cooldown window.

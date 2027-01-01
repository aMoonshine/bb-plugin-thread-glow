## What you get

- **Completion glow**: Colours threads in the sidebar and matching split-pane headers when observed work finishes while the thread is unfocused. Toggle sidebar and pane-header highlights independently, pick separate hex colors or presets for each surface, choose between **Full row**, **Logo only**, or **Logo + background** in the sidebar list, adjust opacity (10% to 80%), and preview changes live in Settings.
- **Split-pane navigation**: Clicking a thread or any **New thread** button (sidebar header, navigation list, or project row) opens it in a new split pane instead of replacing the active view. Hold `Ctrl+Click` or `Cmd+Click` to open in place in the current pane.
- **Middle-click pane close**: Middle-clicking any open split-pane header closes it using BB's close button without touching the sidebar thread list.
- **Short thread titles**: Registers a `thread-title` AI service that keeps new and regenerated thread titles compact (default 2 words / 20 characters, configurable 1–5 words and 12–40 characters, with automatic semantic condensation when a draft runs long) via your signed-in BB account.
- **Auto-compaction**: Automatically runs `/compact` in place once an idle thread reaches your configured token threshold (default `375,000` tokens), with configurable cooldown, provider filter, root-thread filter, and optional focus note.

- **Collapse right panel after last tab closes** hides the thread panel when its last closable tab disappears. Fixed tabs such as Info and Changes do not count. Enabled by default under **Sidebar & Pane Controls**.

## How it works

Every module can be toggled independently under **Settings → Installed plugins → Thread Glow** and syncs live across windows. Highlight state is kept in local browser storage, and auto-compaction stores per-thread cooldowns in BB plugin storage.

## CLI

Inspect settings and thread context sizes with `bb thread-glow status [--all] [--json]`, regenerate a short title with `bb thread-glow title [thread-id] [--json]`, or run compaction with `bb thread-glow compact <thread-id> [--dry-run] [--force] [--json]`.

## Requirements

BB 0.51 or later and Plugin SDK 0.6.216 or later. Short title generation uses your signed-in BB account; other features require no account or external service.

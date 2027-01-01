# Thread Glow

Thread Glow combines six configurable workspace enhancements under **Settings → Installed plugins → Thread Glow**:

1. **Completion Glow** — Highlights threads that transition from `active` to `idle` while unfocused, with independent toggles and `#RRGGBB` colors/presets for the sidebar list and split-pane headers, three sidebar highlight modes (**Full row**, **Logo only**, **Logo + background**), and adjustable opacity (`10–80%`).
2. **Split-Pane Click Navigation** — Plain-clicking a sidebar thread or any **New thread** button opens it in a new split pane; `Ctrl+Click` / `Cmd+Click` opens it in place in the current pane.
3. **Middle-Click Pane Close** — Middle-click an open split-pane title to close that pane via BB's close button.
4. **Short Thread Titles** — Registers a `thread-title` AI service (`Thread Glow · Short Titles`) that generates compact sidebar-fitting titles (default `2` words / `20` chars, configurable `1–5` words and `12–40` chars, with one automatic condensation pass for over-budget drafts) using your signed-in BB account.
5. **Auto Compact** — Automatically runs `/compact` in place when an idle turn finishes at or above the configured token threshold (default `375,000` tokens), with cooldown, provider filter, root-thread toggle, and optional focus note.
6. **Collapse right panel after last tab closes** hides the thread panel when its last closable tab disappears. Fixed tabs such as Info and Changes do not count. Enabled by default under **Sidebar & Pane Controls**.

## CLI

- `bb thread-glow status [--all] [--json]` — Show current plugin settings and active thread context sizes.
- `bb thread-glow title [thread-id] [--json]` — Regenerate a thread title using the active short-title AI service.
- `bb thread-glow compact <thread-id> [--dry-run] [--force] [--json]` — Evaluate or compact a specific thread.

## Requirements

BB 0.51 or later and BB Plugin SDK 0.6.216 or later. Short thread titles use your signed-in BB account; other features require no external account or service.

## Development

```sh
npm install
npm run typecheck
npm test
bb plugin build
bb plugin install .
```

## License

MIT, see [LICENSE](LICENSE).

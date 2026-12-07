# Thread Glow

Thread Glow highlights a thread in orange when it changes from active to idle. The highlight appears in the BB thread list and, for split views, on the matching pane title. Selecting the thread clears it. Starting work again or an error also clears it.

Middle-click an open split-pane title to close that pane. This also works for other open pane titles that have a close button. It does not close threads from the sidebar.

Clicking a thread in the sidebar opens it in a new split pane (or focuses it if already open) instead of replacing the active pane; `Ctrl+Click` / `Cmd+Click` opens it in place in the current pane.

## Requirements

BB 0.47 or later and BB Plugin SDK 0.6.79 or later. No external account or service is required.

## Behaviour and limitations

- A highlight indicates an observed transition to idle, not proof that a task succeeded. Review the thread for the result.
- The plugin detects transitions while the BB window is open; it does not reconstruct older completed work.
- Highlights are stored in the current client window's local storage. Other windows or devices may have different state.
- The plugin uses BB's current sidebar and split-pane markup. A future BB update may change that markup and require a plugin update.
- There are no plugin-specific settings yet.

## Development

Install dependencies with `npm install`, run `npm run typecheck`, then build with `bb plugin build`. Install a local development copy with `bb plugin install .`.

## License

MIT, see [LICENSE](LICENSE).

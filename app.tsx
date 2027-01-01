import { useCallback, useEffect, useRef, useState } from "react";
import {
  definePluginApp,
  experimental_Icon,
  experimental_useAppPanel,
  experimental_usePanelTabs,
  experimental_useSidebarThreads,
  useBbContext,
  useBbNavigate,
  useRealtime,
  useRpc,
  useSidebarSplitLayout,
} from "@get-bb/plugin-sdk/app";
import { panelTransition } from "./lib/panel.js";
import { Button } from "./components/ui/button.js";
import { Checkbox } from "./components/ui/checkbox.js";
import { cn } from "./lib/utils.js";
import type { rpcContract } from "./server.js";
import {
  buildGlowCss,
  DEFAULT_SETTINGS,
  GLOW_CLASS,
  GLOW_COLOR_PRESETS,
  HEADER_CLASS,
  hexColorSchema,
  hexToRgba,
  type GlowSidebarStyle,
  type ThreadGlowSettings,
  type ThreadGlowSettingsPatch,
} from "./settings-model.js";

const KEY = "thread-glow.completed.v1";
const PANE_TITLE = 'div[class~="-my-1"][class~="-ml-2"][class~="rounded-md"]';
const NEW_THREAD_LABEL_RE = /^New thread(?:\s*\(.*\))?$/i;
const THRESHOLD_PRESETS = [
  { label: "200k", value: 200_000 },
  { label: "375k", value: 375_000 },
  { label: "500k", value: 500_000 },
] as const;
const PROVIDER_PRESETS = ["acp-antigravity", "acp-antigravity, codex", "*"] as const;
const INPUT_CLASS =
  "h-8 rounded-md border border-input bg-background px-2.5 text-xs text-foreground shadow-xs focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50";

function closeButtonForTitle(target: EventTarget | null): HTMLButtonElement | null {
  if (!(target instanceof Element) || target.closest("button, a, input, textarea, [contenteditable='true']")) return null;
  const title = target.closest<HTMLElement>(PANE_TITLE);
  const pane = title?.closest<HTMLElement>("[data-split-pane-id]");
  if (!title || !pane || !title.querySelector("p")) return null;
  return Array.from(pane.querySelectorAll<HTMLButtonElement>('button[aria-label="Close pane"]'))
    .find(button => button.closest("[data-split-pane-id]") === pane && !button.disabled) ?? null;
}

function findNewThreadButton(target: EventTarget | null): HTMLButtonElement | null {
  if (!(target instanceof Element)) return null;

  const topListBtn = target.closest<HTMLButtonElement>('[data-sidebar-navigation-item="__bb__/new-thread"] button');
  if (topListBtn && !topListBtn.disabled && !topListBtn.matches('[aria-haspopup="menu"]')) {
    return topListBtn;
  }

  const rowBtn = target.closest<HTMLButtonElement>('[data-sidebar-row-controls] button[aria-label^="New thread in "]');
  if (rowBtn && !rowBtn.disabled) {
    return rowBtn;
  }

  const btn = target.closest<HTMLButtonElement>("button");
  if (!btn || btn.disabled || btn.matches('[aria-haspopup="menu"]') || btn.closest('[role="menu"], [role="dialog"]')) {
    return null;
  }
  const ariaLabel = btn.getAttribute("aria-label");
  if (ariaLabel !== null && NEW_THREAD_LABEL_RE.test(ariaLabel.trim())) {
    return btn;
  }
  if (ariaLabel === null && btn.closest("aside, nav") && btn.textContent?.trim() === "New thread") {
    return btn;
  }
  return null;
}

function useThreadGlowSettings() {
  const rpc = useRpc<typeof rpcContract>();
  const [settings, setSettings] = useState<ThreadGlowSettings>(DEFAULT_SETTINGS);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadSettings = useCallback(async () => {
    try {
      const next = await rpc.call("settings_get", {});
      setSettings(next);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load Thread Glow settings");
    } finally {
      setLoading(false);
    }
  }, [rpc]);

  useEffect(() => {
    void loadSettings();
  }, [loadSettings]);

  useRealtime("settings-changed", () => {
    void loadSettings();
  });

  const updateSettings = useCallback(
    async (patch: ThreadGlowSettingsPatch) => {
      const previous = settings;
      setSettings({ ...previous, ...patch });
      setError(null);
      try {
        const next = await rpc.call("settings_update", patch);
        setSettings(next);
      } catch (err) {
        setSettings(previous);
        setError(err instanceof Error ? err.message : "Failed to save Thread Glow settings");
      }
    },
    [rpc, settings],
  );

  const resetSettings = useCallback(async () => {
    setError(null);
    try {
      const next = await rpc.call("settings_reset", {});
      setSettings(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to reset Thread Glow settings");
    }
  }, [rpc]);

  return { settings, loading, error, updateSettings, resetSettings };
}

// The header row runs inside each thread's panel context, including split panes.
function PanelMonitor({ threadId }: { threadId: string }) {
  const panel = experimental_useAppPanel();
  const { open, tabs } = experimental_usePanelTabs();
  const { settings, loading, error } = useThreadGlowSettings();
  const enabled = !loading && !error && settings.autoCollapsePanelEnabled;
  const hasClosable = tabs.some(tab => tab.closable);
  const previous = useRef<string | null>(null);

  useEffect(() => {
    const { next, collapse } = panelTransition(previous.current, threadId, enabled, open, hasClosable);
    previous.current = next;
    if (collapse) panel.close();
  }, [threadId, enabled, open, hasClosable, panel]);

  return null;
}

function Monitor() {
  const { settings } = useThreadGlowSettings();
  const { threads, status } = experimental_useSidebarThreads();
  const { threadId } = useBbContext();
  const navigate = useBbNavigate();
  const split = useSidebarSplitLayout();
  const focusedThreadId = split
    ? (split.panes.find(pane => pane.isFocused)?.threadId ?? null)
    : threadId;
  const focusedThreadRef = useRef(focusedThreadId);
  focusedThreadRef.current = focusedThreadId;
  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const styleRef = useRef<HTMLStyleElement | null>(null);
  const previous = useRef(new Map<string, string>());
  const completed = useRef(new Set<string>());
  const ready = useRef(false);
  const paneThreads = useRef(new Map<string, string>());
  const paintRef = useRef<() => void>(() => {});
  const dragOriginRef = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    if (styleRef.current) {
      styleRef.current.textContent = buildGlowCss(settings);
    }
  }, [settings]);

  useEffect(() => {
    const syntheticClicks = new WeakSet<Event>();
    try {
      const saved: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
      if (Array.isArray(saved)) completed.current = new Set(saved.filter((v): v is string => typeof v === "string"));
    } catch { /* Ignore invalid saved state. */ }
    const save = () => { try { localStorage.setItem(KEY, JSON.stringify([...completed.current])); } catch {} };
    const paint = () => {
      document.querySelectorAll<HTMLElement>("[data-sidebar-thread-id]").forEach(row => {
        const marked = completed.current.has(row.dataset.sidebarThreadId ?? "");
        if (row.classList.contains(GLOW_CLASS) !== marked) row.classList.toggle(GLOW_CLASS, marked);
      });
      document.querySelectorAll<HTMLElement>("[data-split-pane-id]").forEach(pane => {
        const thread = paneThreads.current.get(pane.dataset.splitPaneId ?? "");
        const marked = !!thread && completed.current.has(thread);
        const header = Array.from(pane.querySelectorAll<HTMLElement>(PANE_TITLE))
          .find(el => el.closest("[data-split-pane-id]") === pane && !!el.querySelector("p"));
        if (header && header.classList.contains(HEADER_CLASS) !== marked) header.classList.toggle(HEADER_CLASS, marked);
      });
    };
    paintRef.current = paint;
    const clearThread = (id: string | null | undefined) => {
      if (id && completed.current.delete(id)) {
        save();
        paint();
      }
    };
    const paneThreadForTarget = (target: EventTarget | null): string | null => {
      if (!(target instanceof Element)) return null;
      let el: Element | null = target.closest("[data-split-pane-id]");
      while (el instanceof HTMLElement) {
        const mapped = paneThreads.current.get(el.dataset.splitPaneId ?? "");
        if (mapped) return mapped;
        el = el.parentElement?.closest("[data-split-pane-id]") ?? null;
      }
      if (target.closest("[data-app-composer], [data-split-pane-id], main")) {
        return focusedThreadRef.current;
      }
      return null;
    };
    const onPointerDown = (event: PointerEvent) => {
      clearThread(paneThreadForTarget(event.target));
      if (event.button !== 0) return;
      dragOriginRef.current = { x: event.clientX, y: event.clientY };
    };
    const onFocusIn = (event: FocusEvent) => {
      clearThread(paneThreadForTarget(event.target));
    };
    const onKeyDown = (event: KeyboardEvent) => {
      clearThread(paneThreadForTarget(event.target) ?? focusedThreadRef.current);
    };
    const onClick = (event: MouseEvent) => {
      if (syntheticClicks.has(event)) return;
      const target = event.target;
      if (!(target instanceof Element)) return;
      clearThread(paneThreadForTarget(target));
      const row = target.closest<HTMLElement>("[data-sidebar-thread-id]");
      const id = row?.dataset.sidebarThreadId;
      clearThread(id);

      if (!settingsRef.current.splitClickEnabled) return;
      if (event.button !== 0 || event.shiftKey || event.altKey) return;

      if (row && id) {
        const nestedInteractive = target.closest('button, input, textarea, [role="menu"], [role="menuitem"]');
        if (nestedInteractive && nestedInteractive !== row) return;
        const origin = dragOriginRef.current;
        dragOriginRef.current = null;
        if (origin && Math.hypot(event.clientX - origin.x, event.clientY - origin.y) > 6) return;

        // Invert sidebar thread click behavior:
        // - Plain click -> open in a new split pane (or focus if already open)
        // - Ctrl+Click / Cmd+Click -> open in the current focused pane (replace)
        const replaceCurrent = event.ctrlKey || event.metaKey;
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
        navigateRef.current.toThread(id, { split: !replaceCurrent });
        return;
      }

      const newThreadBtn = findNewThreadButton(target);
      if (!newThreadBtn) return;
      const origin = dragOriginRef.current;
      dragOriginRef.current = null;
      if (origin && Math.hypot(event.clientX - origin.x, event.clientY - origin.y) > 6) return;

      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      const synthetic = new MouseEvent("click", {
        bubbles: true,
        cancelable: true,
        composed: true,
        view: window,
        detail: event.detail,
        screenX: event.screenX,
        screenY: event.screenY,
        clientX: event.clientX,
        clientY: event.clientY,
        button: 0,
        buttons: event.buttons,
        shiftKey: event.shiftKey,
        altKey: event.altKey,
        ctrlKey: !(event.ctrlKey || event.metaKey),
        metaKey: false,
      });
      syntheticClicks.add(synthetic);
      newThreadBtn.dispatchEvent(synthetic);
    };
    const onMiddleDown = (event: MouseEvent) => {
      if (!settingsRef.current.middleClickCloseEnabled) return;
      if (event.button === 1 && closeButtonForTitle(event.target)) event.preventDefault();
    };
    const onMiddleClick = (event: MouseEvent) => {
      if (!settingsRef.current.middleClickCloseEnabled) return;
      if (event.button !== 1) return;
      const close = closeButtonForTitle(event.target);
      if (!close) return;
      event.preventDefault();
      close.click();
    };
    const style = document.createElement("style");
    style.textContent = buildGlowCss(settingsRef.current);
    document.head.appendChild(style);
    styleRef.current = style;
    const observer = new MutationObserver(paint);
    observer.observe(document.body, { childList: true, subtree: true });
    const onFocus = () => {
      clearThread(focusedThreadRef.current);
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        clearThread(focusedThreadRef.current);
      }
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("focusin", onFocusIn, true);
    document.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("click", onClick, true);
    document.addEventListener("mousedown", onMiddleDown, true);
    document.addEventListener("auxclick", onMiddleClick, true);
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibilityChange);
    paint();
    return () => {
      observer.disconnect();
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("focusin", onFocusIn, true);
      document.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("click", onClick, true);
      document.removeEventListener("mousedown", onMiddleDown, true);
      document.removeEventListener("auxclick", onMiddleClick, true);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      document.querySelectorAll(`.${GLOW_CLASS}, .${HEADER_CLASS}`).forEach(el => el.classList.remove(GLOW_CLASS, HEADER_CLASS));
      paintRef.current = () => {};
      styleRef.current = null;
      style.remove();
    };
  }, []);

  useEffect(() => {
    if (!focusedThreadId || !completed.current.delete(focusedThreadId)) return;
    try { localStorage.setItem(KEY, JSON.stringify([...completed.current])); } catch {}
    paintRef.current();
  }, [focusedThreadId]);

  useEffect(() => {
    if (status !== "ready") return;
    for (const t of threads) {
      const before = previous.current.get(t.id);
      if (ready.current && before === "active" && t.status === "idle" && !(t.id === focusedThreadRef.current && document.hasFocus())) completed.current.add(t.id);
      if (t.status !== "idle") completed.current.delete(t.id);
      previous.current.set(t.id, t.status);
    }
    ready.current = true;
    try { localStorage.setItem(KEY, JSON.stringify([...completed.current])); } catch {}
    paintRef.current();
  }, [threads, status]);

  useEffect(() => {
    paneThreads.current = new Map((split?.panes ?? []).filter(pane => pane.threadId !== null).map(pane => [pane.paneId, pane.threadId as string]));
    paintRef.current();
  }, [split]);
  return null;
}

const BbIcon = experimental_Icon;

const WORD_LIMIT_PRESETS = [2, 3, 4] as const;
const CHAR_LIMIT_PRESETS = [18, 20, 24] as const;
const SIDEBAR_STYLE_OPTIONS: ReadonlyArray<{ value: GlowSidebarStyle; label: string }> = [
  { value: "row", label: "Full row" },
  { value: "icon", label: "Logo only" },
  { value: "icon-bg", label: "Logo + background" },
];
const DEFAULT_TITLE_SAMPLE = "Оптимизация анимаций на сайте Сосны";

function countActiveFeatures(s: ThreadGlowSettings): number {
  return [
    s.glowEnabled,
    s.splitClickEnabled,
    s.middleClickCloseEnabled,
    s.autoCollapsePanelEnabled,
    s.shortTitlesEnabled,
    s.autoCompactEnabled,
  ].filter(Boolean).length;
}

function ColorPickerRow({
  label,
  ariaPrefix,
  value,
  disabled,
  onChange,
}: {
  label: string;
  ariaPrefix: string;
  value: string;
  disabled: boolean;
  onChange: (hex: string) => void;
}) {
  const [hexDraft, setHexDraft] = useState(value);
  const [hexError, setHexError] = useState<string | null>(null);

  useEffect(() => {
    setHexDraft(value);
    setHexError(null);
  }, [value]);

  const commitHex = () => {
    const parsed = hexColorSchema.safeParse(hexDraft);
    if (!parsed.success) {
      setHexError(parsed.error.issues[0]?.message ?? "Invalid #RRGGBB hex color");
      return;
    }
    setHexError(null);
    setHexDraft(parsed.data);
    if (parsed.data !== value) {
      onChange(parsed.data);
    }
  };

  return (
    <div className="space-y-1.5">
      <div className="text-xs font-medium text-muted-foreground">{label}</div>
      <div className="flex flex-wrap items-center gap-2">
        <input
          type="color"
          aria-label={`${ariaPrefix} color picker`}
          disabled={disabled}
          value={value}
          onChange={(e) => {
            const next = e.target.value.toLowerCase();
            setHexDraft(next);
            setHexError(null);
            onChange(next);
          }}
          className="h-8 w-10 cursor-pointer rounded border border-input bg-background p-0.5 disabled:cursor-not-allowed disabled:opacity-50"
        />
        <input
          type="text"
          aria-label={`${ariaPrefix} color hex`}
          disabled={disabled}
          value={hexDraft}
          onChange={(e) => {
            setHexDraft(e.target.value);
            if (hexError) setHexError(null);
          }}
          onBlur={commitHex}
          onKeyDown={(e) => {
            if (e.key === "Enter") commitHex();
          }}
          placeholder="#ff8030"
          className={cn(INPUT_CLASS, "w-28 font-mono")}
        />
        <div className="flex items-center gap-1.5">
          {GLOW_COLOR_PRESETS.map((preset) => {
            const active = value === preset.hex;
            return (
              <button
                key={preset.hex}
                type="button"
                disabled={disabled}
                title={`${preset.label} (${preset.hex})`}
                aria-label={`Use ${preset.label} for ${ariaPrefix}`}
                onClick={() => {
                  setHexDraft(preset.hex);
                  setHexError(null);
                  onChange(preset.hex);
                }}
                className={cn(
                  "size-6 cursor-pointer rounded-full border border-border transition-transform hover:scale-105 disabled:cursor-not-allowed disabled:opacity-50",
                  active && "ring-2 ring-foreground ring-offset-2 ring-offset-background",
                )}
                style={{ backgroundColor: preset.hex }}
              />
            );
          })}
        </div>
      </div>
      {hexError && <div className="text-xs text-destructive">{hexError}</div>}
    </div>
  );
}

function GlowSettingsCard({
  settings,
  onUpdate,
}: {
  settings: ThreadGlowSettings;
  onUpdate: (patch: ThreadGlowSettingsPatch) => Promise<void>;
}) {
  const [opacityDraft, setOpacityDraft] = useState(settings.glowOpacity);

  useEffect(() => {
    setOpacityDraft(settings.glowOpacity);
  }, [settings.glowOpacity]);

  const commitOpacity = () => {
    if (opacityDraft !== settings.glowOpacity) {
      void onUpdate({ glowOpacity: opacityDraft });
    }
  };

  const sidebarActive = settings.glowEnabled && settings.glowSidebarEnabled;
  const headerActive = settings.glowEnabled && settings.glowPaneHeaderEnabled;
  const sidebarRgba = hexToRgba(settings.glowSidebarColor, opacityDraft);
  const sidebarLogoGlowRgba = hexToRgba(settings.glowSidebarColor, Math.min(90, opacityDraft + 25));
  const sidebarHaloRgba = hexToRgba(settings.glowSidebarColor, Math.min(85, opacityDraft + 18));
  const headerRgba = hexToRgba(settings.glowPaneHeaderColor, opacityDraft);

  return (
    <div className="space-y-3 rounded-lg border border-border p-4">
      <label className="flex cursor-pointer items-center justify-between gap-3">
        <span className="flex items-center gap-2.5">
          <Checkbox
            checked={settings.glowEnabled}
            onCheckedChange={(checked) => void onUpdate({ glowEnabled: checked === true })}
          />
          <span>
            <span className="block text-sm font-medium text-foreground">Enable completion glow</span>
            <span className="block text-xs text-muted-foreground">
              Highlights threads that finish while inactive or in another pane.
            </span>
          </span>
        </span>
        <span className="text-xs text-muted-foreground">{settings.glowEnabled ? "Enabled" : "Disabled"}</span>
      </label>

      <div
        className={cn(
          "space-y-4 border-t border-border/60 pt-3 pl-6",
          !settings.glowEnabled && "opacity-60",
        )}
      >
        <div className="space-y-2.5 rounded-md border border-border/60 p-3">
          <label className="flex cursor-pointer items-center justify-between gap-2 text-xs">
            <span className="flex items-center gap-2">
              <Checkbox
                checked={settings.glowSidebarEnabled}
                disabled={!settings.glowEnabled}
                onCheckedChange={(checked) => void onUpdate({ glowSidebarEnabled: checked === true })}
              />
              <span className="font-medium text-foreground">Highlight in sidebar thread list</span>
            </span>
            <span className="text-muted-foreground">{settings.glowSidebarEnabled ? "On" : "Off"}</span>
          </label>

          <div className={cn("space-y-2.5 pl-6", !sidebarActive && "opacity-60")}>
            <div className="space-y-1.5">
              <div className="text-xs font-medium text-muted-foreground">Sidebar highlight mode</div>
              <div className="flex flex-wrap items-center gap-2">
                {SIDEBAR_STYLE_OPTIONS.map((option) => (
                  <Button
                    key={option.value}
                    type="button"
                    size="sm"
                    variant={settings.glowSidebarStyle === option.value ? "default" : "outline"}
                    disabled={!sidebarActive}
                    onClick={() => void onUpdate({ glowSidebarStyle: option.value })}
                  >
                    {option.label}
                  </Button>
                ))}
              </div>
              <div className="text-[11px] text-muted-foreground">
                {settings.glowSidebarStyle === "icon"
                  ? "Colors and glows only the provider logo (no background box) for completed threads and subthreads."
                  : settings.glowSidebarStyle === "icon-bg"
                    ? "Highlights the provider logo together with a glowing pill background."
                    : "Highlights the entire row of completed threads and subthreads."}
              </div>
            </div>

            <ColorPickerRow
              label="Sidebar highlight color"
              ariaPrefix="Sidebar glow"
              value={settings.glowSidebarColor}
              disabled={!sidebarActive}
              onChange={(hex) => void onUpdate({ glowSidebarColor: hex })}
            />

            <div className="space-y-1">
              <div className="text-[11px] font-medium text-muted-foreground">Sidebar preview</div>
              <div
                className="flex items-center gap-2 rounded-md border border-border/60 px-2.5 py-1.5 text-xs font-medium text-foreground transition-colors"
                style={{
                  backgroundColor:
                    sidebarActive && settings.glowSidebarStyle === "row" ? sidebarRgba : undefined,
                }}
              >
                <span
                  className="inline-flex size-4 shrink-0 items-center justify-center rounded text-muted-foreground transition-all"
                  style={
                    sidebarActive && settings.glowSidebarStyle === "icon"
                      ? {
                          color: settings.glowSidebarColor,
                          filter: `drop-shadow(0 0 4px ${sidebarLogoGlowRgba})`,
                        }
                      : sidebarActive && settings.glowSidebarStyle === "icon-bg"
                        ? {
                            color: settings.glowSidebarColor,
                            backgroundColor: sidebarRgba,
                            boxShadow: `0 0 0 2px ${sidebarRgba}, 0 0 8px ${sidebarHaloRgba}`,
                          }
                        : undefined
                  }
                >
                  <BbIcon name="Sparkles" className="size-3.5" />
                </span>
                <span>Анимация Сосны</span>
              </div>
            </div>
          </div>
        </div>

        <div className="space-y-2.5 rounded-md border border-border/60 p-3">
          <label className="flex cursor-pointer items-center justify-between gap-2 text-xs">
            <span className="flex items-center gap-2">
              <Checkbox
                checked={settings.glowPaneHeaderEnabled}
                disabled={!settings.glowEnabled}
                onCheckedChange={(checked) => void onUpdate({ glowPaneHeaderEnabled: checked === true })}
              />
              <span className="font-medium text-foreground">Highlight open pane header</span>
            </span>
            <span className="text-muted-foreground">{settings.glowPaneHeaderEnabled ? "On" : "Off"}</span>
          </label>

          <div className={cn("space-y-2.5 pl-6", !headerActive && "opacity-60")}>
            <ColorPickerRow
              label="Pane header highlight color"
              ariaPrefix="Pane header glow"
              value={settings.glowPaneHeaderColor}
              disabled={!headerActive}
              onChange={(hex) => void onUpdate({ glowPaneHeaderColor: hex })}
            />

            <div className="space-y-1">
              <div className="text-[11px] font-medium text-muted-foreground">Pane header preview</div>
              <div
                className="rounded-md border border-border/60 px-2.5 py-1.5 text-xs font-medium text-foreground transition-colors"
                style={{ backgroundColor: headerActive ? headerRgba : undefined }}
              >
                Фикс ББ Маркетплейс
              </div>
            </div>
          </div>
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium text-muted-foreground">Opacity</span>
            <span className="tabular-nums text-foreground">{opacityDraft}%</span>
          </div>
          <input
            type="range"
            aria-label="Glow opacity"
            min={10}
            max={80}
            step={2}
            disabled={!settings.glowEnabled}
            value={opacityDraft}
            onChange={(e) => setOpacityDraft(Number(e.target.value))}
            onMouseUp={commitOpacity}
            onTouchEnd={commitOpacity}
            onKeyUp={commitOpacity}
            onBlur={commitOpacity}
            className="w-full cursor-pointer accent-foreground disabled:cursor-not-allowed"
          />
        </div>
      </div>
    </div>
  );
}

function NavigationSettingsCard({
  settings,
  onUpdate,
}: {
  settings: ThreadGlowSettings;
  onUpdate: (patch: ThreadGlowSettingsPatch) => Promise<void>;
}) {
  return (
    <div className="space-y-3 rounded-lg border border-border p-4">
      <div className="text-xs font-medium text-muted-foreground">Sidebar &amp; Pane Controls</div>

      <label className="flex cursor-pointer items-center justify-between gap-3">
        <span className="flex items-center gap-2.5">
          <Checkbox
            checked={settings.splitClickEnabled}
            onCheckedChange={(checked) => void onUpdate({ splitClickEnabled: checked === true })}
          />
          <span>
            <span className="block text-sm font-medium text-foreground">
              Open threads &amp; New thread in split pane on click
            </span>
            <span className="block text-xs text-muted-foreground">
              Plain click opens in a new split pane; Ctrl+Click / Cmd+Click replaces the current pane. Applies to sidebar threads and New thread buttons.
            </span>
          </span>
        </span>
        <span className="text-xs text-muted-foreground">{settings.splitClickEnabled ? "Enabled" : "Disabled"}</span>
      </label>

      <label className="flex cursor-pointer items-center justify-between gap-3 border-t border-border/60 pt-2.5">
        <span className="flex items-center gap-2.5">
          <Checkbox
            checked={settings.middleClickCloseEnabled}
            onCheckedChange={(checked) => void onUpdate({ middleClickCloseEnabled: checked === true })}
          />
          <span>
            <span className="block text-sm font-medium text-foreground">Middle-click pane title to close</span>
            <span className="block text-xs text-muted-foreground">
              Middle-clicking any open split-pane header closes that pane.
            </span>
          </span>
        </span>
        <span className="text-xs text-muted-foreground">
          {settings.middleClickCloseEnabled ? "Enabled" : "Disabled"}
        </span>
      </label>

      <label className="flex cursor-pointer items-center justify-between gap-3 border-t border-border/60 pt-2.5">
        <span className="flex items-center gap-2.5">
          <Checkbox
            checked={settings.autoCollapsePanelEnabled}
            onCheckedChange={(checked) => void onUpdate({ autoCollapsePanelEnabled: checked === true })}
          />
          <span>
            <span className="block text-sm font-medium text-foreground">Collapse right panel after last tab closes</span>
            <span className="block text-xs text-muted-foreground">
              Fixed tabs like Info and Changes can stay open. You can still open them manually.
            </span>
          </span>
        </span>
        <span className="text-xs text-muted-foreground">
          {settings.autoCollapsePanelEnabled ? "Enabled" : "Disabled"}
        </span>
      </label>
    </div>
  );
}

function AutoCompactSettingsCard({
  settings,
  onUpdate,
}: {
  settings: ThreadGlowSettings;
  onUpdate: (patch: ThreadGlowSettingsPatch) => Promise<void>;
}) {
  const [thresholdDraft, setThresholdDraft] = useState(String(settings.compactThresholdTokens));
  const [thresholdError, setThresholdError] = useState<string | null>(null);
  const [cooldownDraft, setCooldownDraft] = useState(String(settings.compactCooldownSeconds));
  const [cooldownError, setCooldownError] = useState<string | null>(null);
  const [providersDraft, setProvidersDraft] = useState(settings.compactProviders);
  const [noteDraft, setNoteDraft] = useState(settings.compactNote);

  useEffect(() => {
    setThresholdDraft(String(settings.compactThresholdTokens));
    setThresholdError(null);
  }, [settings.compactThresholdTokens]);

  useEffect(() => {
    setCooldownDraft(String(settings.compactCooldownSeconds));
    setCooldownError(null);
  }, [settings.compactCooldownSeconds]);

  useEffect(() => {
    setProvidersDraft(settings.compactProviders);
  }, [settings.compactProviders]);

  useEffect(() => {
    setNoteDraft(settings.compactNote);
  }, [settings.compactNote]);

  const commitThreshold = () => {
    const num = Number(thresholdDraft);
    if (!Number.isInteger(num) || num < 50_000 || num > 2_000_000) {
      setThresholdError("Enter an integer between 50,000 and 2,000,000 tokens");
      return;
    }
    setThresholdError(null);
    if (num !== settings.compactThresholdTokens) {
      void onUpdate({ compactThresholdTokens: num });
    }
  };

  const commitCooldown = () => {
    const num = Number(cooldownDraft);
    if (!Number.isInteger(num) || num < 10 || num > 86_400) {
      setCooldownError("Enter an integer between 10 and 86,400 seconds");
      return;
    }
    setCooldownError(null);
    if (num !== settings.compactCooldownSeconds) {
      void onUpdate({ compactCooldownSeconds: num });
    }
  };

  const commitProviders = () => {
    const trimmed = providersDraft.trim();
    setProvidersDraft(trimmed);
    if (trimmed !== settings.compactProviders) {
      void onUpdate({ compactProviders: trimmed });
    }
  };

  const commitNote = () => {
    if (noteDraft !== settings.compactNote) {
      void onUpdate({ compactNote: noteDraft });
    }
  };

  return (
    <div className="space-y-3 rounded-lg border border-border p-4">
      <label className="flex cursor-pointer items-center justify-between gap-3">
        <span className="flex items-center gap-2.5">
          <Checkbox
            checked={settings.autoCompactEnabled}
            onCheckedChange={(checked) => void onUpdate({ autoCompactEnabled: checked === true })}
          />
          <span>
            <span className="block text-sm font-medium text-foreground">Enable automatic compaction</span>
            <span className="block text-xs text-muted-foreground">
              Runs /compact in place when an idle turn finishes at or above the token threshold.
            </span>
          </span>
        </span>
        <span className="text-xs text-muted-foreground">
          {settings.autoCompactEnabled ? "Enabled" : "Disabled"}
        </span>
      </label>

      <div
        className={cn(
          "space-y-3 border-t border-border/60 pt-2.5 pl-6",
          !settings.autoCompactEnabled && "opacity-60",
        )}
      >
        <div className="space-y-1.5">
          <div className="text-xs font-medium text-foreground">Compact threshold (tokens)</div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="number"
              aria-label="Compact threshold tokens"
              min={50_000}
              max={2_000_000}
              step={25_000}
              disabled={!settings.autoCompactEnabled}
              value={thresholdDraft}
              onChange={(e) => {
                setThresholdDraft(e.target.value);
                if (thresholdError) setThresholdError(null);
              }}
              onBlur={commitThreshold}
              onKeyDown={(e) => {
                if (e.key === "Enter") commitThreshold();
              }}
              className={cn(INPUT_CLASS, "w-36 tabular-nums")}
            />
            {THRESHOLD_PRESETS.map((preset) => (
              <Button
                key={preset.value}
                type="button"
                variant={settings.compactThresholdTokens === preset.value ? "default" : "outline"}
                size="sm"
                disabled={!settings.autoCompactEnabled}
                onClick={() => {
                  setThresholdDraft(String(preset.value));
                  setThresholdError(null);
                  void onUpdate({ compactThresholdTokens: preset.value });
                }}
              >
                {preset.label}
              </Button>
            ))}
          </div>
          {thresholdError && <div className="text-xs text-destructive">{thresholdError}</div>}
        </div>

        <div className="space-y-1.5">
          <div className="text-xs font-medium text-foreground">Cooldown per thread (seconds)</div>
          <input
            type="number"
            aria-label="Cooldown seconds"
            min={10}
            max={86_400}
            step={30}
            disabled={!settings.autoCompactEnabled}
            value={cooldownDraft}
            onChange={(e) => {
              setCooldownDraft(e.target.value);
              if (cooldownError) setCooldownError(null);
            }}
            onBlur={commitCooldown}
            onKeyDown={(e) => {
              if (e.key === "Enter") commitCooldown();
            }}
            className={cn(INPUT_CLASS, "w-36 tabular-nums")}
          />
          {cooldownError && <div className="text-xs text-destructive">{cooldownError}</div>}
        </div>

        <label className="flex cursor-pointer items-start justify-between gap-2 text-xs">
          <span className="flex items-start gap-2">
            <Checkbox
              checked={settings.compactOnlyRootThreads}
              disabled={!settings.autoCompactEnabled}
              onCheckedChange={(checked) => void onUpdate({ compactOnlyRootThreads: checked === true })}
              className="mt-0.5"
            />
            <span>
              <span className="block font-medium text-foreground">Only root visible threads</span>
              <span className="block text-muted-foreground">
                Skips child subthreads and hidden background threads. Uncheck to also auto-compact persistent subthreads.
              </span>
            </span>
          </span>
          <span className="text-muted-foreground">{settings.compactOnlyRootThreads ? "On" : "Off"}</span>
        </label>

        <div className="space-y-1.5">
          <div className="text-xs font-medium text-foreground">Target providers</div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              aria-label="Target providers"
              disabled={!settings.autoCompactEnabled}
              value={providersDraft}
              onChange={(e) => setProvidersDraft(e.target.value)}
              onBlur={commitProviders}
              onKeyDown={(e) => {
                if (e.key === "Enter") commitProviders();
              }}
              placeholder="acp-antigravity"
              className={cn(INPUT_CLASS, "min-w-48 flex-1 font-mono")}
            />
            {PROVIDER_PRESETS.map((preset) => (
              <Button
                key={preset}
                type="button"
                variant={settings.compactProviders === preset ? "default" : "outline"}
                size="sm"
                disabled={!settings.autoCompactEnabled}
                onClick={() => {
                  setProvidersDraft(preset);
                  void onUpdate({ compactProviders: preset });
                }}
              >
                {preset}
              </Button>
            ))}
          </div>
        </div>

        <div className="space-y-1.5">
          <div className="text-xs font-medium text-foreground">Focus note after /compact (optional)</div>
          <input
            type="text"
            aria-label="Focus note after compact"
            disabled={!settings.autoCompactEnabled}
            value={noteDraft}
            onChange={(e) => setNoteDraft(e.target.value)}
            onBlur={commitNote}
            onKeyDown={(e) => {
              if (e.key === "Enter") commitNote();
            }}
            placeholder="Leave empty for silent /compact"
            className={cn(INPUT_CLASS, "w-full")}
          />
        </div>
      </div>
    </div>
  );
}

function ShortTitlesSettingsCard({
  settings,
  onUpdate,
}: {
  settings: ThreadGlowSettings;
  onUpdate: (patch: ThreadGlowSettingsPatch) => Promise<void>;
}) {
  const rpc = useRpc<typeof rpcContract>();
  const [maxWordsDraft, setMaxWordsDraft] = useState(String(settings.shortTitlesMaxWords));
  const [maxWordsError, setMaxWordsError] = useState<string | null>(null);
  const [maxCharsDraft, setMaxCharsDraft] = useState(String(settings.shortTitlesMaxChars));
  const [maxCharsError, setMaxCharsError] = useState<string | null>(null);
  const [samplePrompt, setSamplePrompt] = useState(DEFAULT_TITLE_SAMPLE);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<string | null>(null);
  const [testError, setTestError] = useState<string | null>(null);

  useEffect(() => {
    setMaxWordsDraft(String(settings.shortTitlesMaxWords));
    setMaxWordsError(null);
  }, [settings.shortTitlesMaxWords]);

  useEffect(() => {
    setMaxCharsDraft(String(settings.shortTitlesMaxChars));
    setMaxCharsError(null);
  }, [settings.shortTitlesMaxChars]);

  const commitMaxWords = () => {
    const num = Number(maxWordsDraft);
    if (!Number.isInteger(num) || num < 1 || num > 5) {
      setMaxWordsError("Enter an integer between 1 and 5 words");
      return;
    }
    setMaxWordsError(null);
    if (num !== settings.shortTitlesMaxWords) {
      void onUpdate({ shortTitlesMaxWords: num });
    }
  };

  const commitMaxChars = () => {
    const num = Number(maxCharsDraft);
    if (!Number.isInteger(num) || num < 12 || num > 40) {
      setMaxCharsError("Enter an integer between 12 and 40 characters");
      return;
    }
    setMaxCharsError(null);
    if (num !== settings.shortTitlesMaxChars) {
      void onUpdate({ shortTitlesMaxChars: num });
    }
  };

  const runTitleTest = async () => {
    const trimmed = samplePrompt.trim();
    if (!trimmed) return;
    setTesting(true);
    setTestResult(null);
    setTestError(null);
    try {
      const res = await rpc.call("title_test", { samplePrompt: trimmed });
      setTestResult(res.title);
    } catch (err) {
      setTestError(err instanceof Error ? err.message : "Failed to test title generation");
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className="space-y-3 rounded-lg border border-border p-4">
      <label className="flex cursor-pointer items-center justify-between gap-3">
        <span className="flex items-center gap-2.5">
          <Checkbox
            checked={settings.shortTitlesEnabled}
            onCheckedChange={(checked) => void onUpdate({ shortTitlesEnabled: checked === true })}
          />
          <span>
            <span className="block text-sm font-medium text-foreground">Enable short thread titles</span>
            <span className="block text-xs text-muted-foreground">
              Generates compact 1–{settings.shortTitlesMaxWords} word titles (up to {settings.shortTitlesMaxChars} chars) that fit cleanly in the sidebar without clipping.
            </span>
          </span>
        </span>
        <span className="text-xs text-muted-foreground">
          {settings.shortTitlesEnabled ? "Enabled" : "Disabled"}
        </span>
      </label>

      <div
        className={cn(
          "space-y-3 border-t border-border/60 pt-2.5 pl-6",
          !settings.shortTitlesEnabled && "opacity-60",
        )}
      >
        <div className="space-y-1.5">
          <div className="text-xs font-medium text-foreground">Max words per title</div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="number"
              aria-label="Max words per title"
              min={1}
              max={5}
              step={1}
              disabled={!settings.shortTitlesEnabled}
              value={maxWordsDraft}
              onChange={(e) => {
                setMaxWordsDraft(e.target.value);
                if (maxWordsError) setMaxWordsError(null);
              }}
              onBlur={commitMaxWords}
              onKeyDown={(e) => {
                if (e.key === "Enter") commitMaxWords();
              }}
              className={cn(INPUT_CLASS, "w-24 tabular-nums")}
            />
            {WORD_LIMIT_PRESETS.map((preset) => (
              <Button
                key={preset}
                type="button"
                variant={settings.shortTitlesMaxWords === preset ? "default" : "outline"}
                size="sm"
                disabled={!settings.shortTitlesEnabled}
                onClick={() => {
                  setMaxWordsDraft(String(preset));
                  setMaxWordsError(null);
                  void onUpdate({ shortTitlesMaxWords: preset });
                }}
              >
                {preset} words
              </Button>
            ))}
          </div>
          {maxWordsError && <div className="text-xs text-destructive">{maxWordsError}</div>}
        </div>

        <div className="space-y-1.5">
          <div className="text-xs font-medium text-foreground">Max characters per title</div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="number"
              aria-label="Max characters per title"
              min={12}
              max={40}
              step={1}
              disabled={!settings.shortTitlesEnabled}
              value={maxCharsDraft}
              onChange={(e) => {
                setMaxCharsDraft(e.target.value);
                if (maxCharsError) setMaxCharsError(null);
              }}
              onBlur={commitMaxChars}
              onKeyDown={(e) => {
                if (e.key === "Enter") commitMaxChars();
              }}
              className={cn(INPUT_CLASS, "w-24 tabular-nums")}
            />
            {CHAR_LIMIT_PRESETS.map((preset) => (
              <Button
                key={preset}
                type="button"
                variant={settings.shortTitlesMaxChars === preset ? "default" : "outline"}
                size="sm"
                disabled={!settings.shortTitlesEnabled}
                onClick={() => {
                  setMaxCharsDraft(String(preset));
                  setMaxCharsError(null);
                  void onUpdate({ shortTitlesMaxChars: preset });
                }}
              >
                {preset} chars
              </Button>
            ))}
          </div>
          {maxCharsError && <div className="text-xs text-destructive">{maxCharsError}</div>}
        </div>

        <div className="space-y-1.5">
          <div className="text-xs font-medium text-foreground">Test title generation</div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              aria-label="Sample task prompt for title test"
              value={samplePrompt}
              onChange={(e) => setSamplePrompt(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void runTitleTest();
              }}
              placeholder="Enter sample task text..."
              className={cn(INPUT_CLASS, "min-w-56 flex-1")}
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={testing || samplePrompt.trim().length === 0}
              onClick={() => void runTitleTest()}
            >
              {testing ? "Testing..." : "Test title"}
            </Button>
          </div>
          {testResult !== null && (
            <div className="inline-flex items-center gap-1.5 rounded-md border border-border bg-secondary/40 px-2.5 py-1 text-xs font-medium text-foreground">
              <span className="text-muted-foreground">Result:</span>
              <span>{testResult}</span>
              <span className="text-muted-foreground tabular-nums">({testResult.length} chars)</span>
            </div>
          )}
          {testError && <div className="text-xs text-destructive">{testError}</div>}
        </div>
      </div>
    </div>
  );
}

function SettingsPanel() {
  const { settings, loading, error, updateSettings, resetSettings } = useThreadGlowSettings();

  if (loading) {
    return <div className="text-sm text-muted-foreground">Loading Thread Glow configuration...</div>;
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-4">
        <div className="text-sm font-medium text-foreground">
          Active modules ({countActiveFeatures(settings)}/6)
        </div>
        <Button variant="outline" size="sm" onClick={() => void resetSettings()}>
          <BbIcon name="RotateCcw" className="size-3.5" />
          Reset defaults
        </Button>
      </div>

      {error && (
        <div className="rounded-lg border border-destructive/50 bg-destructive/10 px-3 py-2 text-xs text-destructive">
          {error}
        </div>
      )}

      <div className="space-y-3">
        <GlowSettingsCard settings={settings} onUpdate={updateSettings} />
        <NavigationSettingsCard settings={settings} onUpdate={updateSettings} />
        <ShortTitlesSettingsCard settings={settings} onUpdate={updateSettings} />
        <AutoCompactSettingsCard settings={settings} onUpdate={updateSettings} />
      </div>
    </div>
  );
}

export default definePluginApp((app) => {
  app.slots.experimental_threadHeaderRow({ id: "panel-monitor", component: PanelMonitor });
  app.slots.experimental_appOverlay({ id: "monitor", component: Monitor });
  app.slots.settingsSection({
    id: "thread-glow",
    title: "Thread Glow",
    description:
      "Configure completion highlights, split-pane navigation, short thread titles, and automatic context compaction.",
    component: SettingsPanel,
  });
});

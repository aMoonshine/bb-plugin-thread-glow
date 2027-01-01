import { panelTransition } from "../lib/panel.ts";
import assert from "node:assert/strict";
import test from "node:test";
import {
  buildGlowCss,
  DEFAULT_SETTINGS,
  GLOW_CLASS,
  HEADER_CLASS,
  hexToRgba,
  mergeSettingsPatch,
  parseSettings,
  toAutoCompactSettings,
} from "../settings-model.ts";

test("DEFAULT_SETTINGS provides expected defaults for glow, navigation, and auto-compact", () => {
  assert.deepEqual(DEFAULT_SETTINGS, {
    glowEnabled: true,
    glowSidebarEnabled: true,
    glowSidebarStyle: "row",
    glowSidebarColor: "#ff8030",
    glowPaneHeaderEnabled: true,
    glowPaneHeaderColor: "#ff8030",
    glowColor: "#ff8030",
    glowOpacity: 38,
    splitClickEnabled: true,
    middleClickCloseEnabled: true,
    autoCollapsePanelEnabled: true,
    shortTitlesEnabled: true,
    shortTitlesMaxWords: 2,
    shortTitlesMaxChars: 20,
    autoCompactEnabled: true,
    compactThresholdTokens: 375_000,
    compactCooldownSeconds: 180,
    compactOnlyRootThreads: true,
    compactProviders: "acp-antigravity",
    compactNote: "",
  });
});

test("parseSettings and mergeSettingsPatch fill defaults, preserve fields, normalize HEX, and reject invalid values", () => {
  assert.deepEqual(parseSettings(undefined), DEFAULT_SETTINGS);
  assert.deepEqual(parseSettings({}), DEFAULT_SETTINGS);

  const merged = mergeSettingsPatch(DEFAULT_SETTINGS, {
    glowColor: "#FF8030",
    glowOpacity: 50,
    splitClickEnabled: false,
    autoCollapsePanelEnabled: false,
    shortTitlesEnabled: false,
    shortTitlesMaxWords: 2,
  });
  assert.equal(merged.glowColor, "#ff8030");
  assert.equal(merged.glowOpacity, 50);
  assert.equal(merged.splitClickEnabled, false);
  assert.equal(merged.autoCollapsePanelEnabled, false);
  assert.equal(merged.middleClickCloseEnabled, true);
  assert.equal(merged.shortTitlesEnabled, false);
  assert.equal(merged.shortTitlesMaxWords, 2);
  assert.equal(merged.compactThresholdTokens, 375_000);

  const upperParsed = parseSettings({ glowColor: "  #00AAFF  " });
  assert.equal(upperParsed.glowColor, "#00aaff");
  assert.equal(upperParsed.glowSidebarColor, "#00aaff");
  assert.equal(upperParsed.glowPaneHeaderColor, "#00aaff");

  const splitColors = mergeSettingsPatch(DEFAULT_SETTINGS, {
    glowSidebarStyle: "icon",
    glowSidebarColor: "#10B981",
    glowPaneHeaderColor: "#38BDF8",
    shortTitlesMaxChars: 18,
  });
  assert.equal(splitColors.glowSidebarStyle, "icon");
  assert.equal(splitColors.glowSidebarColor, "#10b981");
  assert.equal(splitColors.glowPaneHeaderColor, "#38bdf8");
  assert.equal(splitColors.shortTitlesMaxChars, 18);

  const iconBgStyle = mergeSettingsPatch(splitColors, { glowSidebarStyle: "icon-bg" });
  assert.equal(iconBgStyle.glowSidebarStyle, "icon-bg");

  const partialOverride = parseSettings({ glowColor: "#10b981", glowSidebarColor: "#a855f7" });
  assert.equal(partialOverride.glowSidebarColor, "#a855f7");
  assert.equal(partialOverride.glowPaneHeaderColor, "#10b981");

  assert.throws(() => mergeSettingsPatch(DEFAULT_SETTINGS, { glowColor: "#xyz" }));
  assert.throws(() => mergeSettingsPatch(DEFAULT_SETTINGS, { glowSidebarColor: "red" }));
  assert.throws(() => mergeSettingsPatch(DEFAULT_SETTINGS, { glowPaneHeaderColor: "#12345" }));
  assert.throws(() => parseSettings({ glowColor: "#12345" }));
  assert.throws(() => parseSettings({ glowSidebarStyle: "pill" }));

  assert.throws(() => mergeSettingsPatch(DEFAULT_SETTINGS, { glowOpacity: 9 }));
  assert.throws(() => mergeSettingsPatch(DEFAULT_SETTINGS, { glowOpacity: 81 }));

  assert.throws(() => mergeSettingsPatch(DEFAULT_SETTINGS, { compactThresholdTokens: 49_999 }));
  assert.throws(() => mergeSettingsPatch(DEFAULT_SETTINGS, { compactThresholdTokens: 2_000_001 }));

  assert.throws(() => mergeSettingsPatch(DEFAULT_SETTINGS, { compactCooldownSeconds: 9 }));
  assert.throws(() => mergeSettingsPatch(DEFAULT_SETTINGS, { compactCooldownSeconds: 86_401 }));

  assert.throws(() => mergeSettingsPatch(DEFAULT_SETTINGS, { shortTitlesMaxWords: 0 }));
  assert.throws(() => mergeSettingsPatch(DEFAULT_SETTINGS, { shortTitlesMaxWords: 6 }));
  assert.throws(() => mergeSettingsPatch(DEFAULT_SETTINGS, { shortTitlesMaxChars: 11 }));
  assert.throws(() => mergeSettingsPatch(DEFAULT_SETTINGS, { shortTitlesMaxChars: 41 }));
});

test("hexToRgba converts #rrggbb and percentage opacity to CSS rgba()", () => {
  assert.equal(hexToRgba("#ff8030", 38), "rgba(255, 128, 48, 0.38)");
  assert.equal(hexToRgba("#10B981", 10), "rgba(16, 185, 129, 0.1)");
  assert.equal(hexToRgba("#000000", 80), "rgba(0, 0, 0, 0.8)");
});

test("buildGlowCss respects master and per-surface glow toggles", () => {
  const rgba = "rgba(255, 128, 48, 0.38)";
  assert.equal(
    buildGlowCss({
      ...DEFAULT_SETTINGS,
      glowEnabled: false,
    }),
    "",
  );

  assert.equal(
    buildGlowCss({
      ...DEFAULT_SETTINGS,
      glowSidebarEnabled: false,
      glowPaneHeaderEnabled: false,
    }),
    "",
  );

  const sidebarOnly = buildGlowCss({
    ...DEFAULT_SETTINGS,
    glowPaneHeaderEnabled: false,
  });
  assert.match(sidebarOnly, new RegExp(GLOW_CLASS));
  assert.ok(!sidebarOnly.includes(HEADER_CLASS));
  assert.ok(sidebarOnly.includes(rgba));

  const headerOnly = buildGlowCss({
    ...DEFAULT_SETTINGS,
    glowSidebarEnabled: false,
  });
  assert.ok(!headerOnly.includes(GLOW_CLASS));
  assert.match(headerOnly, new RegExp(HEADER_CLASS));
  assert.ok(headerOnly.includes(rgba));

  const both = buildGlowCss(DEFAULT_SETTINGS);
  assert.ok(both.includes(GLOW_CLASS));
  assert.ok(both.includes(HEADER_CLASS));
  assert.ok(both.includes(rgba));

  const iconOnlyMode = buildGlowCss({
    ...DEFAULT_SETTINGS,
    glowSidebarStyle: "icon",
    glowSidebarColor: "#10b981",
    glowPaneHeaderColor: "#38bdf8",
    glowOpacity: 40,
  });
  assert.ok(iconOnlyMode.includes("[data-sidebar-thread-provider]"));
  assert.ok(iconOnlyMode.includes("color: #10b981 !important;"));
  assert.ok(iconOnlyMode.includes("drop-shadow("));
  assert.ok(!iconOnlyMode.includes("box-shadow:"));
  assert.ok(!iconOnlyMode.includes(`.group\\/thread-row:has(a.${GLOW_CLASS}) {`));
  assert.ok(iconOnlyMode.includes(`.${HEADER_CLASS} { background-color: rgba(56, 189, 248, 0.4) !important; }`));

  const iconBgMode = buildGlowCss({
    ...DEFAULT_SETTINGS,
    glowSidebarStyle: "icon-bg",
    glowSidebarColor: "#10b981",
    glowPaneHeaderColor: "#38bdf8",
    glowOpacity: 40,
  });
  assert.ok(iconBgMode.includes("[data-sidebar-thread-provider]"));
  assert.ok(iconBgMode.includes("color: #10b981 !important;"));
  assert.ok(iconBgMode.includes("background-color: rgba(16, 185, 129, 0.4) !important;"));
  assert.ok(iconBgMode.includes("box-shadow:"));
  assert.ok(!iconBgMode.includes(`.group\\/thread-row:has(a.${GLOW_CLASS}) {`));
  assert.ok(iconBgMode.includes(`.${HEADER_CLASS} { background-color: rgba(56, 189, 248, 0.4) !important; }`));
});

test("toAutoCompactSettings maps ThreadGlowSettings cleanly to AutoCompactSettings", () => {
  const settings = mergeSettingsPatch(DEFAULT_SETTINGS, {
    autoCompactEnabled: false,
    compactThresholdTokens: 250_000,
    compactCooldownSeconds: 90,
    compactOnlyRootThreads: false,
    compactProviders: "acp-antigravity, codex",
    compactNote: "Keep decisions",
  });

  assert.deepEqual(toAutoCompactSettings(settings), {
    enabled: false,
    thresholdTokens: 250_000,
    cooldownSeconds: 90,
    onlyRootThreads: false,
    providers: "acp-antigravity, codex",
    compactNote: "Keep decisions",
  });
});

test("collapse once on the last closable tab, ignoring fixed tabs and manual reopen", () => {
  let previous: string | null = null;
  function observe(...closable: boolean[]) {
    const { next, collapse } = panelTransition(previous, "a", true, true, closable.some(Boolean));
    previous = next;
    return collapse;
  }
  assert.equal(observe(false, false), false);
  assert.equal(observe(false, false, true, true), false);
  assert.equal(observe(false, false, true), false);
  assert.equal(observe(false, false), true);
  assert.equal(observe(false, false), false);
});

test("switching threads, disabling or hiding the panel clears pending collapse", () => {
  const cleared = { next: null, collapse: false };
  assert.deepEqual(panelTransition("a", "b", true, true, false), cleared);
  assert.deepEqual(panelTransition("a", "a", false, true, false), cleared);
  assert.deepEqual(panelTransition("a", "a", true, false, true), cleared);
  assert.deepEqual(panelTransition(null, "a", true, true, false), cleared);
});

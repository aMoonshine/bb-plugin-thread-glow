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
    glowPaneHeaderEnabled: true,
    glowColor: "#ff8030",
    glowOpacity: 38,
    splitClickEnabled: true,
    middleClickCloseEnabled: true,
    shortTitlesEnabled: true,
    shortTitlesMaxWords: 3,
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
    shortTitlesEnabled: false,
    shortTitlesMaxWords: 2,
  });
  assert.equal(merged.glowColor, "#ff8030");
  assert.equal(merged.glowOpacity, 50);
  assert.equal(merged.splitClickEnabled, false);
  assert.equal(merged.middleClickCloseEnabled, true);
  assert.equal(merged.shortTitlesEnabled, false);
  assert.equal(merged.shortTitlesMaxWords, 2);
  assert.equal(merged.compactThresholdTokens, 375_000);

  const upperParsed = parseSettings({ glowColor: "  #00AAFF  " });
  assert.equal(upperParsed.glowColor, "#00aaff");

  assert.throws(() => mergeSettingsPatch(DEFAULT_SETTINGS, { glowColor: "#xyz" }));
  assert.throws(() => mergeSettingsPatch(DEFAULT_SETTINGS, { glowColor: "red" }));
  assert.throws(() => parseSettings({ glowColor: "#12345" }));

  assert.throws(() => mergeSettingsPatch(DEFAULT_SETTINGS, { glowOpacity: 9 }));
  assert.throws(() => mergeSettingsPatch(DEFAULT_SETTINGS, { glowOpacity: 81 }));

  assert.throws(() => mergeSettingsPatch(DEFAULT_SETTINGS, { compactThresholdTokens: 49_999 }));
  assert.throws(() => mergeSettingsPatch(DEFAULT_SETTINGS, { compactThresholdTokens: 2_000_001 }));

  assert.throws(() => mergeSettingsPatch(DEFAULT_SETTINGS, { compactCooldownSeconds: 9 }));
  assert.throws(() => mergeSettingsPatch(DEFAULT_SETTINGS, { compactCooldownSeconds: 86_401 }));

  assert.throws(() => mergeSettingsPatch(DEFAULT_SETTINGS, { shortTitlesMaxWords: 0 }));
  assert.throws(() => mergeSettingsPatch(DEFAULT_SETTINGS, { shortTitlesMaxWords: 6 }));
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

import { z } from "zod";
import type { AutoCompactSettings } from "./compact-policy.js";

export const GLOW_CLASS = "thread-glow-completed";
export const HEADER_CLASS = "thread-glow-pane-header";

export const GLOW_COLOR_PRESETS = [
  { label: "Orange", hex: "#ff8030" },
  { label: "Emerald", hex: "#10b981" },
  { label: "Sky", hex: "#38bdf8" },
  { label: "Violet", hex: "#a855f7" },
  { label: "Amber", hex: "#f59e0b" },
  { label: "Rose", hex: "#f43f5e" },
] as const;

export const hexColorSchema = z
  .string()
  .trim()
  .regex(/^#[0-9a-fA-F]{6}$/, "Color must be a #RRGGBB hex value")
  .transform((value) => value.toLowerCase());

export const threadGlowSettingsSchema = z.object({
  glowEnabled: z.boolean().default(true),
  glowSidebarEnabled: z.boolean().default(true),
  glowPaneHeaderEnabled: z.boolean().default(true),
  glowColor: hexColorSchema.default("#ff8030"),
  glowOpacity: z.number().int().min(10).max(80).default(38),
  splitClickEnabled: z.boolean().default(true),
  middleClickCloseEnabled: z.boolean().default(true),
  shortTitlesEnabled: z.boolean().default(true),
  shortTitlesMaxWords: z.number().int().min(1).max(5).default(3),
  autoCompactEnabled: z.boolean().default(true),
  compactThresholdTokens: z.number().int().min(50_000).max(2_000_000).default(375_000),
  compactCooldownSeconds: z.number().int().min(10).max(86_400).default(180),
  compactOnlyRootThreads: z.boolean().default(true),
  compactProviders: z.string().trim().max(500).default("acp-antigravity"),
  compactNote: z.string().max(1000).default(""),
});

export const threadGlowSettingsPatchSchema = z
  .object({
    glowEnabled: z.boolean().optional(),
    glowSidebarEnabled: z.boolean().optional(),
    glowPaneHeaderEnabled: z.boolean().optional(),
    glowColor: hexColorSchema.optional(),
    glowOpacity: z.number().int().min(10).max(80).optional(),
    splitClickEnabled: z.boolean().optional(),
    middleClickCloseEnabled: z.boolean().optional(),
    shortTitlesEnabled: z.boolean().optional(),
    shortTitlesMaxWords: z.number().int().min(1).max(5).optional(),
    autoCompactEnabled: z.boolean().optional(),
    compactThresholdTokens: z.number().int().min(50_000).max(2_000_000).optional(),
    compactCooldownSeconds: z.number().int().min(10).max(86_400).optional(),
    compactOnlyRootThreads: z.boolean().optional(),
    compactProviders: z.string().trim().max(500).optional(),
    compactNote: z.string().max(1000).optional(),
  })
  .strict();

export type ThreadGlowSettings = z.infer<typeof threadGlowSettingsSchema>;
export type ThreadGlowSettingsPatch = z.infer<typeof threadGlowSettingsPatchSchema>;

export const DEFAULT_SETTINGS: ThreadGlowSettings = threadGlowSettingsSchema.parse({});

/** Parses settings input, filling omitted fields with defaults and rejecting invalid values. */
export function parseSettings(raw: unknown): ThreadGlowSettings {
  return threadGlowSettingsSchema.parse(raw ?? {});
}

/** Parses persisted settings safely, falling back to defaults when stored data is corrupt. */
export function safeParseSettings(raw: unknown): ThreadGlowSettings {
  const result = threadGlowSettingsSchema.safeParse(raw ?? {});
  return result.success ? result.data : { ...DEFAULT_SETTINGS };
}

/** Validates and applies a partial settings patch onto the current settings object. */
export function mergeSettingsPatch(
  current: ThreadGlowSettings,
  patch: ThreadGlowSettingsPatch,
): ThreadGlowSettings {
  const validPatch = threadGlowSettingsPatchSchema.parse(patch);
  return threadGlowSettingsSchema.parse({ ...current, ...validPatch });
}

/** Converts a #rrggbb hex string and integer percentage (10..80) into a CSS rgba() string. */
export function hexToRgba(hex: string, opacityPercent: number): string {
  const normalized = hexColorSchema.parse(hex);
  const r = Number.parseInt(normalized.slice(1, 3), 16);
  const g = Number.parseInt(normalized.slice(3, 5), 16);
  const b = Number.parseInt(normalized.slice(5, 7), 16);
  const alpha = Number((Math.min(100, Math.max(0, opacityPercent)) / 100).toFixed(2));
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/** Builds the runtime stylesheet for sidebar and split-pane completion highlights. */
export function buildGlowCss(
  settings: Pick<
    ThreadGlowSettings,
    | "glowEnabled"
    | "glowSidebarEnabled"
    | "glowPaneHeaderEnabled"
    | "glowColor"
    | "glowOpacity"
  >,
): string {
  if (!settings.glowEnabled) return "";
  const rules: string[] = [];
  const rgba = hexToRgba(settings.glowColor, settings.glowOpacity);
  if (settings.glowSidebarEnabled) {
    rules.push(`.group\\/thread-row:has(a.${GLOW_CLASS}) { background-color: ${rgba} !important; }`);
  }
  if (settings.glowPaneHeaderEnabled) {
    rules.push(`.${HEADER_CLASS} { background-color: ${rgba} !important; }`);
  }
  return rules.join(" ");
}

/** Projects ThreadGlowSettings into the AutoCompactSettings shape used by compact-policy. */
export function toAutoCompactSettings(settings: ThreadGlowSettings): AutoCompactSettings {
  return {
    enabled: settings.autoCompactEnabled,
    thresholdTokens: settings.compactThresholdTokens,
    cooldownSeconds: settings.compactCooldownSeconds,
    onlyRootThreads: settings.compactOnlyRootThreads,
    providers: settings.compactProviders,
    compactNote: settings.compactNote,
  };
}

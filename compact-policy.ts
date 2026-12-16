export interface AutoCompactSettings {
  enabled: boolean;
  thresholdTokens: number;
  cooldownSeconds: number;
  onlyRootThreads: boolean;
  providers: string;
  compactNote: string;
}

export interface CompactRecord {
  at: number;
  contextBoundarySeq: number | null;
  usedTokensAtTrigger: number;
}

export interface ThreadCandidate {
  id: string;
  providerId: string;
  status?: string;
  parentThreadId: string | null;
  visibility: string;
  archivedAt: number | string | null;
  deletedAt: number | string | null;
  contextBoundarySeq?: number | null;
}

export type CompactDecision =
  | { compact: true; usedTokens: number; thresholdTokens: number }
  | { compact: false; reason: string };

export const DEFAULT_SETTINGS: AutoCompactSettings = {
  enabled: true,
  thresholdTokens: 375_000,
  cooldownSeconds: 180,
  onlyRootThreads: true,
  providers: "acp-antigravity",
  compactNote: "",
};

/**
 * Matches a provider id against a comma-separated pattern list.
 * Supports `*` / `all`, exact ids, and `-` prefix matches (e.g. `acp-antigravity` matches `acp-antigravity-acp`).
 */
export function matchesProviderFilter(providerId: string, filter: string): boolean {
  const tokens = filter
    .split(",")
    .map((part) => part.trim().toLowerCase())
    .filter(Boolean);
  if (tokens.length === 0) return false;
  const target = providerId.trim().toLowerCase();
  return tokens.some(
    (token) =>
      token === "*" ||
      token === "all" ||
      target === token ||
      target.startsWith(`${token}-`),
  );
}

/**
 * Decides whether an idle thread should be compacted now, enforcing filters and anti-loop guards.
 */
export function shouldAutoCompact(params: {
  thread: ThreadCandidate;
  usedTokens: number | null | undefined;
  queuedCount: number;
  settings: AutoCompactSettings;
  previousRecord?: CompactRecord | null;
  nowMs?: number;
}): CompactDecision {
  const { thread, usedTokens, queuedCount, settings, previousRecord } = params;
  const nowMs = params.nowMs ?? Date.now();

  if (!settings.enabled) {
    return { compact: false, reason: "disabled" };
  }
  if (thread.archivedAt !== null || thread.deletedAt !== null) {
    return { compact: false, reason: "archived-or-deleted" };
  }
  if (thread.status !== undefined && thread.status !== "idle") {
    return { compact: false, reason: "not-idle" };
  }
  if (
    settings.onlyRootThreads &&
    (thread.parentThreadId !== null || thread.visibility === "hidden")
  ) {
    return { compact: false, reason: "non-root-or-hidden" };
  }
  if (!matchesProviderFilter(thread.providerId, settings.providers)) {
    return { compact: false, reason: "provider-filtered" };
  }
  if (queuedCount > 0) {
    return { compact: false, reason: "queued-messages-pending" };
  }
  if (typeof usedTokens !== "number" || !Number.isFinite(usedTokens) || usedTokens <= 0) {
    return { compact: false, reason: "no-usage-data" };
  }
  if (usedTokens < settings.thresholdTokens) {
    return { compact: false, reason: "below-threshold" };
  }

  if (previousRecord) {
    const elapsedMs = nowMs - previousRecord.at;
    if (elapsedMs < settings.cooldownSeconds * 1000) {
      return { compact: false, reason: "cooldown" };
    }
    const boundary = thread.contextBoundarySeq ?? null;
    if (
      boundary === previousRecord.contextBoundarySeq &&
      usedTokens <= previousRecord.usedTokensAtTrigger + 5_000 &&
      elapsedMs < 3_600_000
    ) {
      return { compact: false, reason: "unchanged-since-last-compact" };
    }
  }

  return {
    compact: true,
    usedTokens,
    thresholdTokens: settings.thresholdTokens,
  };
}

/** Formats the `/compact` command text with an optional focus note. */
export function buildCompactCommandText(compactNote: string): string {
  const note = compactNote.trim();
  return note.length > 0 ? `/compact ${note}` : "/compact";
}

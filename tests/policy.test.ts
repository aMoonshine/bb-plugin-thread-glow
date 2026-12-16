import assert from "node:assert/strict";
import test from "node:test";
import {
  buildCompactCommandText,
  DEFAULT_SETTINGS,
  matchesProviderFilter,
  shouldAutoCompact,
  type ThreadCandidate,
} from "../compact-policy.ts";

function makeThread(overrides: Partial<ThreadCandidate> = {}): ThreadCandidate {
  return {
    id: "thr_test",
    providerId: "acp-antigravity-acp",
    parentThreadId: null,
    visibility: "visible",
    archivedAt: null,
    deletedAt: null,
    contextBoundarySeq: null,
    ...overrides,
  };
}

test("matchesProviderFilter handles wildcards, exact ids, and hyphenated variants", () => {
  assert.equal(matchesProviderFilter("acp-antigravity-acp", "acp-antigravity"), true);
  assert.equal(matchesProviderFilter("acp-antigravity", "acp-antigravity"), true);
  assert.equal(matchesProviderFilter("codex", "acp-antigravity"), false);
  assert.equal(matchesProviderFilter("codex", "acp-antigravity, codex"), true);
  assert.equal(matchesProviderFilter("anything", "*"), true);
  assert.equal(matchesProviderFilter("acp-antigravity", ""), false);
});

test("shouldAutoCompact triggers at or above threshold and skips below threshold", () => {
  const below = shouldAutoCompact({
    thread: makeThread(),
    usedTokens: 374_999,
    queuedCount: 0,
    settings: DEFAULT_SETTINGS,
    nowMs: 1_000_000,
  });
  assert.deepEqual(below, { compact: false, reason: "below-threshold" });

  const atLimit = shouldAutoCompact({
    thread: makeThread(),
    usedTokens: 375_000,
    queuedCount: 0,
    settings: DEFAULT_SETTINGS,
    nowMs: 1_000_000,
  });
  assert.deepEqual(atLimit, {
    compact: true,
    usedTokens: 375_000,
    thresholdTokens: 375_000,
  });
});

test("shouldAutoCompact guards against child threads, queued prompts, and repeat loops", () => {
  assert.deepEqual(
    shouldAutoCompact({
      thread: makeThread({ parentThreadId: "thr_parent" }),
      usedTokens: 450_000,
      queuedCount: 0,
      settings: DEFAULT_SETTINGS,
    }),
    { compact: false, reason: "non-root-or-hidden" },
  );

  assert.deepEqual(
    shouldAutoCompact({
      thread: makeThread(),
      usedTokens: 450_000,
      queuedCount: 1,
      settings: DEFAULT_SETTINGS,
    }),
    { compact: false, reason: "queued-messages-pending" },
  );

  assert.deepEqual(
    shouldAutoCompact({
      thread: makeThread({ contextBoundarySeq: 12 }),
      usedTokens: 400_000,
      queuedCount: 0,
      settings: DEFAULT_SETTINGS,
      previousRecord: {
        at: 950_000,
        contextBoundarySeq: 12,
        usedTokensAtTrigger: 400_000,
      },
      nowMs: 1_000_000,
    }),
    { compact: false, reason: "cooldown" },
  );

  // Even after cooldown expires, do not loop if context didn't move or advance boundary
  assert.deepEqual(
    shouldAutoCompact({
      thread: makeThread({ contextBoundarySeq: 12 }),
      usedTokens: 401_000,
      queuedCount: 0,
      settings: DEFAULT_SETTINGS,
      previousRecord: {
        at: 500_000,
        contextBoundarySeq: 12,
        usedTokensAtTrigger: 400_000,
      },
      nowMs: 1_000_000,
    }),
    { compact: false, reason: "unchanged-since-last-compact" },
  );
});

test("shouldAutoCompact allows child subthreads when onlyRootThreads is false, while still skipping archived/deleted", () => {
  const allowChildren = { ...DEFAULT_SETTINGS, onlyRootThreads: false };

  assert.deepEqual(
    shouldAutoCompact({
      thread: makeThread({ parentThreadId: "thr_parent" }),
      usedTokens: 420_000,
      queuedCount: 0,
      settings: allowChildren,
      nowMs: 1_000_000,
    }),
    {
      compact: true,
      usedTokens: 420_000,
      thresholdTokens: 375_000,
    },
  );

  assert.deepEqual(
    shouldAutoCompact({
      thread: makeThread({ parentThreadId: "thr_parent", archivedAt: 123_456 }),
      usedTokens: 420_000,
      queuedCount: 0,
      settings: allowChildren,
      nowMs: 1_000_000,
    }),
    { compact: false, reason: "archived-or-deleted" },
  );

  assert.deepEqual(
    shouldAutoCompact({
      thread: makeThread({ parentThreadId: "thr_parent", deletedAt: "2026-12-08T00:00:00Z" }),
      usedTokens: 420_000,
      queuedCount: 0,
      settings: allowChildren,
      nowMs: 1_000_000,
    }),
    { compact: false, reason: "archived-or-deleted" },
  );
});

test("shouldAutoCompact skips non-idle threads when status is provided", () => {
  assert.deepEqual(
    shouldAutoCompact({
      thread: makeThread({ status: "active" }),
      usedTokens: 450_000,
      queuedCount: 0,
      settings: DEFAULT_SETTINGS,
      nowMs: 1_000_000,
    }),
    { compact: false, reason: "not-idle" },
  );

  assert.deepEqual(
    shouldAutoCompact({
      thread: makeThread({ status: "idle" }),
      usedTokens: 450_000,
      queuedCount: 0,
      settings: DEFAULT_SETTINGS,
      nowMs: 1_000_000,
    }),
    { compact: true, usedTokens: 450_000, thresholdTokens: 375_000 },
  );
});

test("buildCompactCommandText keeps bare /compact by default and trims notes", () => {
  assert.equal(buildCompactCommandText(""), "/compact");
  assert.equal(buildCompactCommandText("   "), "/compact");
  assert.equal(buildCompactCommandText("Keep DB decisions"), "/compact Keep DB decisions");
});

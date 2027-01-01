import {
  defineRpcContract,
  type BbPluginApi,
  type PluginAiServiceStatus,
} from "@get-bb/plugin-sdk";
import { z } from "zod";
import {
  buildCompactCommandText,
  shouldAutoCompact,
  type CompactRecord,
  type ThreadCandidate,
} from "./compact-policy.ts";
import {
  DEFAULT_SETTINGS,
  mergeSettingsPatch,
  safeParseSettings,
  threadGlowSettingsPatchSchema,
  threadGlowSettingsSchema,
  toAutoCompactSettings,
  type ThreadGlowSettings,
} from "./settings-model.ts";
import {
  buildShortTitleCondensePrompt,
  buildShortTitlePromptFromTask,
  cleanShortTitle,
  exceedsShortTitleBudget,
  extractTitleTaskContext,
  isThreadTitlePrompt,
  rewriteAiPromptForShortTitle,
  SHORT_TITLE_DISPLAY_NAME,
  SHORT_TITLE_SERVICE_ID,
} from "./short-titles.ts";

export const SETTINGS_CHANGED_CHANNEL = "settings-changed";
const SETTINGS_KV_KEY = "settings";
const COMPACT_RECORD_PREFIX = "compact:";
const IDLE_SETTLE_MS = 350;
const ACCOUNT_PLUGIN_ID = "bb-account";
const ACCOUNT_STATUS_METHOD = "bb-account.v1.status";
const ACCOUNT_FETCH_METHOD = "bb-account.v1.fetch";
const BB_AI_COMPLETE_PATH = "/api/ai/v1/complete";
const ACCOUNT_SIGN_IN_MESSAGE = "Sign in to your bb account";
const ACCOUNT_DOWN_MESSAGE = "The bb account plugin is not running";

const accountStatusRawSchema = z.object({
  state: z.string(),
  account: z.unknown(),
});
const accountFetchOutputSchema = z.object({
  status: z.number().int(),
  body: z.unknown(),
});
const aiCompleteSuccessSchema = z.object({ text: z.string() });
const aiCompleteErrorSchema = z.object({
  error: z.object({ message: z.string() }),
});

export const rpcContract = defineRpcContract({
  settings_get: {
    input: z.object({}).default({}),
    output: threadGlowSettingsSchema,
  },
  settings_update: {
    input: threadGlowSettingsPatchSchema,
    output: threadGlowSettingsSchema,
  },
  settings_reset: {
    input: z.object({}).default({}),
    output: threadGlowSettingsSchema,
  },
  title_test: {
    input: z.object({ samplePrompt: z.string().trim().min(1).max(1000) }).strict(),
    output: z.object({ title: z.string() }).strict(),
  },
});

function compactRecordKey(threadId: string): string {
  return `${COMPACT_RECORD_PREFIX}${threadId}`;
}

function isThreadActiveConflictError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const rec = error as {
    code?: unknown;
    message?: unknown;
    details?: { reason?: unknown };
  };
  if (rec.details?.reason === "already_active" || rec.code === "already_active") {
    return true;
  }
  if (
    typeof rec.message === "string" &&
    /already[_ ]active|thread is already active|not idle/i.test(rec.message)
  ) {
    return true;
  }
  return false;
}

export default async function plugin(bb: BbPluginApi) {
  let currentSettings: ThreadGlowSettings = safeParseSettings(
    await bb.storage.kv.get<unknown>(SETTINGS_KV_KEY),
  );

  async function persistSettings(next: ThreadGlowSettings): Promise<ThreadGlowSettings> {
    currentSettings = next;
    await bb.storage.kv.set(SETTINGS_KV_KEY, next);
    bb.realtime.publish(SETTINGS_CHANGED_CHANNEL, { updatedAt: Date.now() });
    return next;
  }

  async function getAccountStatus(): Promise<{ signedIn: boolean; message?: string }> {
    try {
      const raw = await bb.sdk.plugins.callRpc({
        pluginId: ACCOUNT_PLUGIN_ID,
        method: ACCOUNT_STATUS_METHOD,
        input: {},
        outputSchema: accountStatusRawSchema,
      });
      if (raw.state !== "signed-in") {
        return { signedIn: false, message: ACCOUNT_SIGN_IN_MESSAGE };
      }
      return { signedIn: true };
    } catch {
      return { signedIn: false, message: ACCOUNT_DOWN_MESSAGE };
    }
  }

  async function callBbComplete(prompt: string, signal?: AbortSignal): Promise<string> {
    const status = await getAccountStatus();
    if (!status.signedIn) {
      throw new Error(status.message ?? ACCOUNT_SIGN_IN_MESSAGE);
    }
    const response = await bb.sdk.plugins.callRpc({
      pluginId: ACCOUNT_PLUGIN_ID,
      method: ACCOUNT_FETCH_METHOD,
      input: {
        target: "api",
        method: "POST",
        path: BB_AI_COMPLETE_PATH,
        body: { prompt },
        timeoutMs: 7_000,
      },
      outputSchema: accountFetchOutputSchema,
      ...(signal === undefined ? {} : { signal }),
    });
    if (response.status === 401) {
      throw new Error(ACCOUNT_SIGN_IN_MESSAGE);
    }
    if (response.status !== 200) {
      const errParsed = aiCompleteErrorSchema.safeParse(response.body);
      throw new Error(
        errParsed.success
          ? errParsed.data.error.message
          : `bb cloud answered HTTP ${response.status}`,
      );
    }
    const okParsed = aiCompleteSuccessSchema.safeParse(response.body);
    if (!okParsed.success) {
      throw new Error("bb cloud returned an invalid reply");
    }
    return okParsed.data.text;
  }

  async function syncAiServiceSelection({ forceSelect }: { forceSelect: boolean }): Promise<void> {
    try {
      const ai = await bb.sdk.system.aiServices();
      const sel = ai.selections["thread-title"];
      const isOurs =
        sel.mode === "service" &&
        sel.pluginId === bb.pluginId &&
        sel.serviceId === SHORT_TITLE_SERVICE_ID;
      if (currentSettings.shortTitlesEnabled) {
        if (!isOurs && (forceSelect || sel.mode === "automatic")) {
          await bb.sdk.system.setAiServiceSelection({
            task: "thread-title",
            selection: {
              mode: "service",
              pluginId: bb.pluginId,
              serviceId: SHORT_TITLE_SERVICE_ID,
            },
          });
        }
      } else if (isOurs) {
        await bb.sdk.system.setAiServiceSelection({
          task: "thread-title",
          selection: { mode: "automatic" },
        });
      }
    } catch (error) {
      bb.log.warn(
        `short-titles AI service selection sync failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  async function generateShortTitleWithBudget(
    initialPrompt: string,
    taskContext: string,
    signal?: AbortSignal,
  ): Promise<string> {
    const raw = await callBbComplete(initialPrompt, signal);
    const cleaned = cleanShortTitle(raw) || raw.trim();
    const { shortTitlesMaxWords: maxWords, shortTitlesMaxChars: maxChars } = currentSettings;
    if (!exceedsShortTitleBudget(cleaned, maxWords, maxChars)) {
      return cleaned;
    }
    try {
      const condensePrompt = buildShortTitleCondensePrompt(cleaned, taskContext, maxWords, maxChars);
      const retryRaw = await callBbComplete(condensePrompt, signal);
      const retryCleaned = cleanShortTitle(retryRaw);
      if (retryCleaned && retryCleaned.length < cleaned.length) {
        return retryCleaned;
      }
    } catch {
      // Keep the initial cleaned title if the optional condense pass fails or times out.
    }
    return cleaned;
  }

  bb.experimental_aiServices.register({
    id: SHORT_TITLE_SERVICE_ID,
    displayName: SHORT_TITLE_DISPLAY_NAME,
    status: async (): Promise<PluginAiServiceStatus> => {
      const acc = await getAccountStatus();
      return acc.signedIn
        ? { ready: true }
        : { ready: false, message: acc.message ?? ACCOUNT_SIGN_IN_MESSAGE };
    },
    complete: async (prompt, { signal }) => {
      const isTitle = isThreadTitlePrompt(prompt);
      if (!isTitle) {
        return callBbComplete(prompt, signal);
      }
      const { taskSection } = extractTitleTaskContext(prompt);
      const effectivePrompt = rewriteAiPromptForShortTitle(
        prompt,
        currentSettings.shortTitlesMaxWords,
        currentSettings.shortTitlesMaxChars,
      );
      return generateShortTitleWithBudget(effectivePrompt, taskSection, signal);
    },
  });

  const syncTimer = setTimeout(() => {
    void syncAiServiceSelection({ forceSelect: false });
  }, 500);
  syncTimer.unref?.();

  bb.rpc.register(rpcContract, {
    settings_get: async () => currentSettings,
    settings_update: async (patch) => {
      const next = mergeSettingsPatch(currentSettings, patch);
      const saved = await persistSettings(next);
      if (patch.shortTitlesEnabled !== undefined) {
        await syncAiServiceSelection({ forceSelect: patch.shortTitlesEnabled === true });
      }
      return saved;
    },
    settings_reset: async () => {
      const saved = await persistSettings({ ...DEFAULT_SETTINGS });
      await syncAiServiceSelection({ forceSelect: false });
      return saved;
    },
    title_test: async ({ samplePrompt }, rpcCtx) => {
      const prompt = buildShortTitlePromptFromTask(
        samplePrompt,
        currentSettings.shortTitlesMaxWords,
        null,
        currentSettings.shortTitlesMaxChars,
      );
      const title = await generateShortTitleWithBudget(
        prompt,
        samplePrompt,
        rpcCtx.experimental_signal,
      );
      return { title };
    },
  });

  const inFlight = new Set<string>();
  const pendingIdleSettle = new Map<string, () => void>();

  function cancelIdleSettle(threadId: string): void {
    const cancel = pendingIdleSettle.get(threadId);
    if (cancel) {
      pendingIdleSettle.delete(threadId);
      cancel();
    }
  }

  function waitForIdleSettle(threadId: string, ms: number): Promise<boolean> {
    cancelIdleSettle(threadId);
    if (ms <= 0) return Promise.resolve(true);
    return new Promise((resolve) => {
      let done = false;
      const finish = (settled: boolean) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        if (pendingIdleSettle.get(threadId) === cancel) {
          pendingIdleSettle.delete(threadId);
        }
        resolve(settled);
      };
      const cancel = () => finish(false);
      const timer = setTimeout(() => finish(true), ms);
      timer.unref?.();
      pendingIdleSettle.set(threadId, cancel);
    });
  }

  async function resolveUsedTokens(
    thread: ThreadCandidate & { contextWindowUsage?: { usedTokens: number } | null },
  ): Promise<number | null> {
    if (typeof thread.contextWindowUsage?.usedTokens === "number") {
      return thread.contextWindowUsage.usedTokens;
    }
    const ctx = await bb.sdk.threads.context({ threadId: thread.id });
    return ctx.usage?.usedTokens ?? null;
  }

  async function dispatchCompaction(
    thread: ThreadCandidate,
    compactNote: string,
  ): Promise<"native-compact" | "slash-compact"> {
    const text = buildCompactCommandText(compactNote);
    let slashCompactCmd:
      | {
          source: "command" | "skill";
          origin: "builtin" | "project" | "user";
          argumentHint: string | null;
        }
      | undefined;

    try {
      const head = await bb.sdk.threads.experimental_headState({
        threadId: thread.id,
      });
      slashCompactCmd = head.providerCommands?.find(
        (entry) => entry.name === "compact" && entry.source === "command",
      );
    } catch {
      // Ignore headState probe errors and fall back cleanly below.
    }

    if (!slashCompactCmd && text === "/compact") {
      try {
        await bb.sdk.threads.compact({ threadId: thread.id });
        return "native-compact";
      } catch (error) {
        if (isThreadActiveConflictError(error)) {
          throw error;
        }
        // Provider without supportsManualCompaction (e.g. ACP) uses /compact slash message below.
      }
    }

    const mentions = slashCompactCmd
      ? [
          {
            start: 0,
            end: "/compact".length,
            resource: {
              kind: "command" as const,
              trigger: "/" as const,
              name: "compact",
              source: slashCompactCmd.source,
              origin: slashCompactCmd.origin,
              label: "compact",
              argumentHint: slashCompactCmd.argumentHint,
            },
          },
        ]
      : [];

    await bb.sdk.threads.send({
      threadId: thread.id,
      input: [{ type: "text", text, mentions }],
      mode: "start",
    });
    return "slash-compact";
  }

  async function evaluateThread(
    thread: ThreadCandidate & { contextWindowUsage?: { usedTokens: number } | null },
    options: { dryRun?: boolean; forceIgnoreCooldown?: boolean } = {},
  ) {
    if (inFlight.has(thread.id)) {
      return { action: "skipped" as const, reason: "in-flight" as const };
    }
    inFlight.add(thread.id);
    try {
      const compactSettings = toAutoCompactSettings(currentSettings);
      const fetched = await bb.sdk.threads
        .get({ threadId: thread.id })
        .catch(() => null);
      const liveThread: ThreadCandidate & { contextWindowUsage?: { usedTokens: number } | null } =
        fetched ? { ...thread, ...fetched } : thread;
      const [usedTokens, queued, prevRecord] = await Promise.all([
        resolveUsedTokens(liveThread),
        bb.sdk.threads.queuedMessages.list({ threadId: thread.id }),
        options.forceIgnoreCooldown
          ? Promise.resolve(null)
          : bb.storage.kv.get<CompactRecord>(compactRecordKey(thread.id)),
      ]);

      const decision = shouldAutoCompact({
        thread: liveThread,
        usedTokens,
        queuedCount: queued.length,
        settings: compactSettings,
        previousRecord: prevRecord,
      });

      if (!decision.compact) {
        return {
          action: "skipped" as const,
          reason: decision.reason,
          usedTokens,
        };
      }

      if (options.dryRun) {
        return {
          action: "would-compact" as const,
          usedTokens: decision.usedTokens,
          thresholdTokens: decision.thresholdTokens,
        };
      }

      let method: "native-compact" | "slash-compact";
      try {
        method = await dispatchCompaction(liveThread, compactSettings.compactNote);
      } catch (error) {
        if (isThreadActiveConflictError(error)) {
          return {
            action: "skipped" as const,
            reason: "thread-became-active" as const,
            usedTokens: decision.usedTokens,
          };
        }
        throw error;
      }

      const record: CompactRecord = {
        at: Date.now(),
        contextBoundarySeq: liveThread.contextBoundarySeq ?? null,
        usedTokensAtTrigger: decision.usedTokens,
      };
      await bb.storage.kv.set(compactRecordKey(thread.id), record);

      bb.log.info(
        `compacted thread=${liveThread.id} provider=${liveThread.providerId} tokens=${decision.usedTokens} via=${method}`,
      );
      return {
        action: "compacted" as const,
        method,
        usedTokens: decision.usedTokens,
        thresholdTokens: decision.thresholdTokens,
      };
    } finally {
      inFlight.delete(thread.id);
    }
  }

  bb.events.on("thread.active", ({ thread }) => {
    cancelIdleSettle(thread.id);
  });

  bb.events.on("thread.idle", async ({ thread }) => {
    try {
      if (!currentSettings.autoCompactEnabled) return;
      const settled = await waitForIdleSettle(thread.id, IDLE_SETTLE_MS);
      if (!settled) {
        bb.log.info(`thread.idle thread=${thread.id} skipped=became-active-during-settle`);
        return;
      }
      const result = await evaluateThread(thread);
      if (
        result.action === "skipped" &&
        result.reason !== "disabled" &&
        result.reason !== "below-threshold" &&
        result.reason !== "provider-filtered" &&
        result.reason !== "non-root-or-hidden"
      ) {
        bb.log.info(
          `thread.idle thread=${thread.id} skipped=${result.reason} tokens=${result.usedTokens ?? "unknown"}`,
        );
      }
    } catch (error) {
      bb.log.warn(
        `thread.idle auto-compact failed for ${thread.id}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  });

  const usageText = [
    "Usage:",
    "  bb thread-glow status [--all] [--json]",
    "  bb thread-glow compact <thread-id> [--dry-run] [--force] [--json]",
    "  bb thread-glow title [thread-id] [--json]",
  ].join("\n");

  bb.cli.register({
    name: "thread-glow",
    summary: "Inspect Thread Glow settings, thread context usage, regenerate short titles, and run auto-compaction",
    commands: [
      {
        name: "status",
        summary: "Show current settings and active thread context sizes",
        usage: "bb thread-glow status [--all] [--json]",
      },
      {
        name: "compact",
        summary: "Evaluate or compact a specific thread",
        usage: "bb thread-glow compact <thread-id> [--dry-run] [--force] [--json]",
      },
      {
        name: "title",
        summary: "Regenerate a thread title using the active short-title AI service",
        usage: "bb thread-glow title [thread-id] [--json]",
      },
    ],
    async run(argv, ctx) {
      const json = argv.includes("--json");
      const all = argv.includes("--all");
      const dryRun = argv.includes("--dry-run");
      const force = argv.includes("--force");
      const positional = argv.filter(
        (arg) => arg !== "--json" && arg !== "--all" && arg !== "--dry-run" && arg !== "--force",
      );
      const [cmd, rawTargetId] = positional;

      if (!cmd || cmd === "help" || cmd === "--help" || cmd === "-h") {
        return { exitCode: 0, stdout: usageText };
      }

      if (cmd === "status") {
        const listed = await bb.sdk.threads.list({ limit: 50 });
        const rows = await Promise.all(
          listed
            .filter((t) => all || !t.parentThreadId)
            .map(async (t) => {
              const usedTokens = await resolveUsedTokens(t);
              return {
                id: t.id,
                providerId: t.providerId,
                title: t.title,
                usedTokens,
                aboveThreshold:
                  typeof usedTokens === "number" &&
                  usedTokens >= currentSettings.compactThresholdTokens,
              };
            }),
        );
        const payload = { settings: currentSettings, threads: rows };
        if (json) {
          return { exitCode: 0, stdout: JSON.stringify(payload, null, 2) };
        }
        const header = [
          `Thread Glow: glow=${currentSettings.glowEnabled ? `sidebar(${currentSettings.glowSidebarEnabled ? `${currentSettings.glowSidebarStyle}:${currentSettings.glowSidebarColor}` : "off"}) header(${currentSettings.glowPaneHeaderEnabled ? currentSettings.glowPaneHeaderColor : "off"}) @${currentSettings.glowOpacity}%` : "off"}`,
          `splitClick=${currentSettings.splitClickEnabled}`,
          `autoCollapsePanel=${currentSettings.autoCollapsePanelEnabled}`,
          `middleClose=${currentSettings.middleClickCloseEnabled}`,
          `shortTitles=${currentSettings.shortTitlesEnabled ? `on(<=${currentSettings.shortTitlesMaxWords}w,<=${currentSettings.shortTitlesMaxChars}ch)` : "off"}`,
          `autoCompact=${currentSettings.autoCompactEnabled} (${currentSettings.compactThresholdTokens} tok, providers=${currentSettings.compactProviders})`,
        ].join(", ");
        const lines = rows.map(
          (r) =>
            `${r.aboveThreshold ? "!" : " "} ${r.id}  [${r.providerId}]  ${r.usedTokens ?? "?"} tok  ${r.title}`,
        );
        return { exitCode: 0, stdout: [header, ...lines].join("\n") };
      }

      const targetId = rawTargetId ?? ctx.threadId;
      if (cmd === "compact" && targetId) {
        const thread = await bb.sdk.threads.get({ threadId: targetId });
        const result = await evaluateThread(thread, {
          dryRun,
          forceIgnoreCooldown: force,
        });
        return {
          exitCode: 0,
          stdout: json
            ? JSON.stringify(result, null, 2)
            : `${targetId}: ${result.action}${"reason" in result ? ` (${result.reason})` : ""}`,
        };
      }

      if (cmd === "title" && targetId) {
        const updated = await bb.sdk.threads.experimental_regenerateTitle({ threadId: targetId });
        const title = updated.title ?? (await bb.sdk.threads.get({ threadId: targetId })).title;
        return {
          exitCode: 0,
          stdout: json
            ? JSON.stringify({ threadId: targetId, title }, null, 2)
            : `${targetId}: ${title}`,
        };
      }

      return { exitCode: 1, stderr: usageText };
    },
  });

  bb.onDispose(() => {
    clearTimeout(syncTimer);
    for (const cancel of Array.from(pendingIdleSettle.values())) {
      cancel();
    }
    pendingIdleSettle.clear();
    inFlight.clear();
  });
}

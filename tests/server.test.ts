import assert from "node:assert/strict";
import test from "node:test";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { DEFAULT_SETTINGS } from "../settings-model.ts";
import plugin, { rpcContract, SETTINGS_CHANGED_CHANNEL } from "../server.ts";

interface StubOptions {
  initialKv?: Record<string, unknown>;
  threads?: Record<string, Record<string, unknown>>;
  usedTokensByThread?: Record<string, number | null>;
  queuedCountByThread?: Record<string, number>;
  headCommandsByThread?: Record<
    string,
    Array<{
      name: string;
      source: "command" | "skill";
      origin: "builtin" | "project" | "user";
      argumentHint: string | null;
    }>
  >;
  accountState?: "signed-in" | "signed-out" | "unavailable";
  aiReplyText?: string;
  aiReplyQueue?: string[];
  sendErrorOnce?: Error;
  initialThreadTitleSelection?:
    | { mode: "automatic" }
    | { mode: "off" }
    | { mode: "service"; pluginId: string; serviceId: string };
  regeneratedTitleByThread?: Record<string, string>;
}

interface RegisteredAiService {
  id: string;
  displayName: string;
  complete?: (prompt: string, opts: { signal: AbortSignal }) => Promise<string>;
  status?: () => Promise<{ ready: true } | { ready: false; message: string }>;
}

function createStubBb(options: StubOptions = {}) {
  const kv = new Map<string, unknown>(Object.entries(options.initialKv ?? {}));
  const published: Array<{ channel: string; payload: unknown }> = [];
  const rpcHandlers: Record<string, (input: unknown, ctx: unknown) => Promise<unknown>> = {};
  const eventHandlers = new Map<string, Array<(payload: unknown) => unknown>>();
  let cliRegistration: {
    name: string;
    run: (argv: string[], ctx: Record<string, unknown>) => Promise<{ exitCode: number; stdout?: string; stderr?: string }>;
  } | null = null;
  const disposeHooks: Array<() => unknown> = [];

  const compactCalls: string[] = [];
  const sendCalls: Array<{ threadId: string; input: unknown; mode?: string }> = [];
  const logs: Array<{ level: string; message: string }> = [];
  const aiFetchCalls: Array<{ path: string; body: unknown }> = [];
  const setAiSelectionCalls: Array<{ task: string; selection: unknown }> = [];
  const regenerateCalls: string[] = [];
  let aiService: RegisteredAiService | null = null;
  let threadTitleSelection = options.initialThreadTitleSelection ?? { mode: "automatic" as const };

  const bb = {
    pluginId: "thread-glow",
    log: {
      debug: (message: string) => logs.push({ level: "debug", message }),
      info: (message: string) => logs.push({ level: "info", message }),
      warn: (message: string) => logs.push({ level: "warn", message }),
      error: (message: string) => logs.push({ level: "error", message }),
    },
    storage: {
      kv: {
        get: async <T>(key: string) => (kv.has(key) ? (kv.get(key) as T) : null),
        set: async (key: string, value: unknown) => {
          kv.set(key, value);
        },
        delete: async (key: string) => {
          kv.delete(key);
        },
        list: async () => [],
      },
    },
    rpc: {
      register: (_contract: unknown, handlers: Record<string, (input: unknown, ctx: unknown) => Promise<unknown>>) => {
        Object.assign(rpcHandlers, handlers);
      },
    },
    realtime: {
      publish: (channel: string, payload: unknown) => {
        published.push({ channel, payload });
      },
    },
    events: {
      on: (event: string, handler: (payload: unknown) => unknown) => {
        const list = eventHandlers.get(event) ?? [];
        list.push(handler);
        eventHandlers.set(event, list);
      },
    },
    cli: {
      register: (registration: NonNullable<typeof cliRegistration>) => {
        cliRegistration = registration;
      },
    },
    onDispose: (hook: () => unknown) => {
      disposeHooks.push(hook);
    },
    experimental_aiServices: {
      register: (decl: RegisteredAiService) => {
        aiService = decl;
        return { dispose: () => {} };
      },
    },
    sdk: {
      plugins: {
        callRpc: async (args: {
          pluginId: string;
          method: string;
          input?: Record<string, unknown>;
          outputSchema: { parse: (v: unknown) => unknown };
        }) => {
          if (args.pluginId === "bb-account" && args.method === "bb-account.v1.status") {
            if (options.accountState === "unavailable") {
              throw new Error("bb-account unavailable");
            }
            const raw =
              options.accountState === "signed-out"
                ? { state: "signed-out", revision: 1, account: null }
                : {
                    state: "signed-in",
                    revision: 1,
                    account: {
                      userId: "u1",
                      githubLogin: "aMoonshine",
                      name: "Alex",
                      baseUrl: "https://getbb.app",
                    },
                  };
            return args.outputSchema.parse(raw);
          }
          if (args.pluginId === "bb-account" && args.method === "bb-account.v1.fetch") {
            aiFetchCalls.push({
              path: String(args.input?.path ?? ""),
              body: args.input?.body,
            });
            const queued = options.aiReplyQueue?.[aiFetchCalls.length - 1];
            const raw = {
              status: 200,
              body: { text: queued ?? options.aiReplyText ?? "Плагин Swarm Board" },
            };
            return args.outputSchema.parse(raw);
          }
          throw new Error(`Unexpected callRpc: ${args.pluginId}.${args.method}`);
        },
      },
      system: {
        aiServices: async () => ({
          selections: {
            "thread-title": threadTitleSelection,
            "commit-message": { mode: "automatic" as const },
            voice: { mode: "automatic" as const },
          },
          services: [],
        }),
        setAiServiceSelection: async (args: { task: string; selection: typeof threadTitleSelection }) => {
          setAiSelectionCalls.push(args);
          if (args.task === "thread-title") {
            threadTitleSelection = args.selection;
          }
          return {
            selections: {
              "thread-title": threadTitleSelection,
              "commit-message": { mode: "automatic" as const },
              voice: { mode: "automatic" as const },
            },
            services: [],
          };
        },
      },
      threads: {
        list: async () => Object.values(options.threads ?? {}),
        get: async ({ threadId }: { threadId: string }) => {
          const t = options.threads?.[threadId];
          if (!t) throw new Error(`Thread not found: ${threadId}`);
          return t;
        },
        experimental_regenerateTitle: async ({ threadId }: { threadId: string }) => {
          regenerateCalls.push(threadId);
          const base = options.threads?.[threadId] ?? makeThread(threadId);
          const title = options.regeneratedTitleByThread?.[threadId] ?? "Плагин Swarm Board";
          return { ...base, title };
        },
        context: async ({ threadId }: { threadId: string }) => {
          const used = options.usedTokensByThread?.[threadId] ?? null;
          return { usage: used === null ? null : { usedTokens: used } };
        },
        queuedMessages: {
          list: async ({ threadId }: { threadId: string }) =>
            Array.from({ length: options.queuedCountByThread?.[threadId] ?? 0 }, (_, i) => ({ id: `q_${i}` })),
        },
        experimental_headState: async ({ threadId }: { threadId: string }) => ({
          providerCommands: options.headCommandsByThread?.[threadId] ?? [],
        }),
        compact: async ({ threadId }: { threadId: string }) => {
          compactCalls.push(threadId);
          return { ok: true };
        },
        send: async (args: { threadId: string; input: unknown; mode?: string }) => {
          sendCalls.push(args);
          if (options.sendErrorOnce) {
            const err = options.sendErrorOnce;
            options.sendErrorOnce = undefined;
            throw err;
          }
          return { ok: true };
        },
      },
    },
  };

  async function callRpc<K extends keyof typeof rpcContract>(
    method: K,
    input: unknown,
  ) {
    const schemaInput = rpcContract[method].input as { parse: (v: unknown) => unknown };
    const parsedInput = schemaInput.parse(input);
    const handler = rpcHandlers[String(method)];
    assert.ok(handler, `Missing RPC handler for ${String(method)}`);
    const result = await handler(parsedInput, {});
    const schemaOutput = rpcContract[method].output as { parse: (v: unknown) => unknown };
    return schemaOutput.parse(result);
  }

  return {
    bb: bb as unknown as BbPluginApi,
    kv,
    published,
    compactCalls,
    sendCalls,
    logs,
    disposeHooks,
    aiFetchCalls,
    setAiSelectionCalls,
    regenerateCalls,
    getAiService: () => aiService,
    getThreadTitleSelection: () => threadTitleSelection,
    dispose: async () => {
      for (const hook of disposeHooks) await hook();
    },
    callRpc,
    emitIdle: async (thread: Record<string, unknown>) => {
      const handlers = eventHandlers.get("thread.idle") ?? [];
      for (const h of handlers) {
        await h({ thread });
      }
    },
    emitActive: async (thread: Record<string, unknown>) => {
      const handlers = eventHandlers.get("thread.active") ?? [];
      for (const h of handlers) {
        await h({ thread });
      }
    },
    runCli: async (argv: string[]) => {
      assert.ok(cliRegistration, "Expected CLI registration");
      return cliRegistration.run(argv, {});
    },
    cliName: () => cliRegistration?.name,
  };
}

function makeThread(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    status: "idle",
    providerId: "acp-antigravity-acp",
    parentThreadId: null,
    visibility: "visible",
    archivedAt: null,
    deletedAt: null,
    contextBoundarySeq: 1,
    title: `Thread ${id}`,
    ...overrides,
  };
}

test("existing installs retain preferences and can persist panel collapse opt-out", async () => {
  const stub = createStubBb({ initialKv: { settings: { splitClickEnabled: false } } });
  await plugin(stub.bb);
  const expected = { ...DEFAULT_SETTINGS, splitClickEnabled: false };
  assert.deepEqual(await stub.callRpc("settings_get", {}), expected);
  await stub.callRpc("settings_update", { autoCollapsePanelEnabled: false });
  assert.deepEqual(stub.kv.get("settings"), { ...expected, autoCollapsePanelEnabled: false });
  await stub.dispose();
});

test("RPC settings_get, settings_update, and settings_reset manage KV and publish realtime", async () => {
  const stub = createStubBb();
  await plugin(stub.bb);

  const initial = await stub.callRpc("settings_get", {});
  assert.deepEqual(initial, DEFAULT_SETTINGS);

  const updated = await stub.callRpc("settings_update", {
    glowColor: "#10B981",
    glowOpacity: 52,
    splitClickEnabled: false,
    compactThresholdTokens: 250_000,
  });
  assert.equal((updated as typeof DEFAULT_SETTINGS).glowColor, "#10b981");
  assert.equal((updated as typeof DEFAULT_SETTINGS).glowOpacity, 52);
  assert.equal((updated as typeof DEFAULT_SETTINGS).splitClickEnabled, false);
  assert.equal((updated as typeof DEFAULT_SETTINGS).compactThresholdTokens, 250_000);
  assert.deepEqual(stub.kv.get("settings"), updated);
  assert.equal(stub.published.length, 1);
  assert.equal(stub.published[0]?.channel, SETTINGS_CHANGED_CHANNEL);

  await assert.rejects(
    () => stub.callRpc("settings_update", { glowColor: "not-a-hex" }),
  );

  const reset = await stub.callRpc("settings_reset", {});
  assert.deepEqual(reset, DEFAULT_SETTINGS);
  assert.deepEqual(stub.kv.get("settings"), DEFAULT_SETTINGS);
  assert.equal(stub.published.length, 2);
  await stub.dispose();
});

test("thread.idle skips when disabled and dispatches /compact via mention or native fallback when enabled", async () => {
  const thrSlash = makeThread("thr_slash", { contextWindowUsage: { usedTokens: 400_000 } });
  const thrNative = makeThread("thr_native", {
    providerId: "codex",
    contextWindowUsage: { usedTokens: 410_000 },
  });
  const stub = createStubBb({
    threads: { thr_slash: thrSlash, thr_native: thrNative },
    headCommandsByThread: {
      thr_slash: [
        { name: "compact", source: "command", origin: "builtin", argumentHint: null },
      ],
      thr_native: [],
    },
  });
  await plugin(stub.bb);

  await stub.callRpc("settings_update", { autoCompactEnabled: false });
  await stub.emitIdle(thrSlash);
  assert.equal(stub.sendCalls.length, 0);
  assert.equal(stub.compactCalls.length, 0);

  await stub.callRpc("settings_update", {
    autoCompactEnabled: true,
    compactProviders: "acp-antigravity, codex",
    compactNote: "",
  });

  await stub.emitIdle(thrSlash);
  assert.equal(stub.sendCalls.length, 1);
  assert.equal(stub.sendCalls[0]?.threadId, "thr_slash");
  assert.equal(stub.sendCalls[0]?.mode, "start");
  const firstInput = (stub.sendCalls[0]?.input as Array<{ text: string; mentions: unknown[] }>)[0];
  assert.equal(firstInput?.text, "/compact");
  assert.equal(firstInput?.mentions.length, 1);

  await stub.emitIdle(thrNative);
  assert.deepEqual(stub.compactCalls, ["thr_native"]);
  await stub.dispose();
});

test("CLI thread-glow status --json and compact --dry-run --json return structured JSON", async () => {
  const thr = makeThread("thr_1");
  const stub = createStubBb({
    threads: { thr_1: thr },
    usedTokensByThread: { thr_1: 420_000 },
  });
  await plugin(stub.bb);

  assert.equal(stub.cliName(), "thread-glow");

  const statusRes = await stub.runCli(["status", "--json"]);
  assert.equal(statusRes.exitCode, 0);
  const statusJson = JSON.parse(statusRes.stdout ?? "{}") as {
    settings: typeof DEFAULT_SETTINGS;
    threads: Array<{ id: string; usedTokens: number; aboveThreshold: boolean }>;
  };
  assert.equal(statusJson.settings.compactThresholdTokens, 375_000);
  assert.equal(statusJson.threads[0]?.id, "thr_1");
  assert.equal(statusJson.threads[0]?.aboveThreshold, true);

  const dryRes = await stub.runCli(["compact", "thr_1", "--dry-run", "--json"]);
  assert.equal(dryRes.exitCode, 0);
  const dryJson = JSON.parse(dryRes.stdout ?? "{}") as {
    action: string;
    usedTokens: number;
    thresholdTokens: number;
  };
  assert.equal(dryJson.action, "would-compact");
  assert.equal(dryJson.usedTokens, 420_000);
  assert.equal(stub.sendCalls.length, 0);
  assert.equal(stub.compactCalls.length, 0);
  await stub.dispose();
});

test("short-titles AI service status reflects bb-account sign-in state", async () => {
  const signedIn = createStubBb({ accountState: "signed-in" });
  await plugin(signedIn.bb);
  const svcIn = signedIn.getAiService();
  assert.ok(svcIn?.status);
  assert.deepEqual(await svcIn.status(), { ready: true });
  await signedIn.dispose();

  const signedOut = createStubBb({ accountState: "signed-out" });
  await plugin(signedOut.bb);
  const svcOut = signedOut.getAiService();
  assert.ok(svcOut?.status);
  const outStatus = await svcOut.status();
  assert.equal(outStatus.ready, false);
  await signedOut.dispose();
});

test("short-titles AI service rewrites title prompts, condenses over-budget drafts once, and passes commit prompts untouched", async () => {
  const stub = createStubBb({
    aiReplyQueue: ['"Оптимизация анимаций Sosny".', "Анимация Сосны", "fix: commit msg"],
  });
  await plugin(stub.bb);
  const svc = stub.getAiService();
  assert.ok(svc?.complete);

  const bbTitlePrompt = [
    "You create concise titles for coding tasks.",
    "Keep it under about 40 characters.",
    "",
    "Task:",
    "Оптимизация анимаций на сайте Сосны",
  ].join("\n");

  const title = await svc.complete(bbTitlePrompt, { signal: new AbortController().signal });
  assert.equal(title, "Анимация Сосны");
  assert.equal(stub.aiFetchCalls.length, 2);
  assert.equal(stub.aiFetchCalls[0]?.path, "/api/ai/v1/complete");
  const sentPrompt = (stub.aiFetchCalls[0]?.body as { prompt: string }).prompt;
  assert.ok(sentPrompt.includes("1 to 2"));
  assert.ok(sentPrompt.includes("20 characters"));
  const retryPrompt = (stub.aiFetchCalls[1]?.body as { prompt: string }).prompt;
  assert.ok(retryPrompt.includes("Оптимизация анимаций Sosny"));

  const commitPrompt = "Write a concise git commit message for server.ts";
  await svc.complete(commitPrompt, { signal: new AbortController().signal });
  assert.equal(stub.aiFetchCalls.length, 3);
  assert.equal((stub.aiFetchCalls[2]?.body as { prompt: string }).prompt, commitPrompt);

  await stub.dispose();
});

test("toggling shortTitlesEnabled syncs BB thread-title AI service selection without overriding custom choices", async () => {
  const stub = createStubBb({ initialThreadTitleSelection: { mode: "automatic" } });
  await plugin(stub.bb);

  await stub.callRpc("settings_update", { shortTitlesEnabled: true });
  assert.deepEqual(stub.getThreadTitleSelection(), {
    mode: "service",
    pluginId: "thread-glow",
    serviceId: "short-titles",
  });

  await stub.callRpc("settings_update", { shortTitlesEnabled: false });
  assert.deepEqual(stub.getThreadTitleSelection(), { mode: "automatic" });

  await stub.dispose();

  const customStub = createStubBb({
    initialThreadTitleSelection: { mode: "service", pluginId: "provider-codex", serviceId: "codex" },
    initialKv: { settings: { shortTitlesEnabled: true } },
  });
  await plugin(customStub.bb);
  await customStub.callRpc("settings_update", { shortTitlesEnabled: false });
  assert.deepEqual(customStub.getThreadTitleSelection(), {
    mode: "service",
    pluginId: "provider-codex",
    serviceId: "codex",
  });
  await customStub.dispose();
});

test("RPC title_test and CLI thread-glow title generate short titles", async () => {
  const thr = makeThread("thr_1");
  const stub = createStubBb({
    threads: { thr_1: thr },
    aiReplyText: "Контент-завод",
    regeneratedTitleByThread: { thr_1: "Плагин Swarm Board" },
  });
  await plugin(stub.bb);

  const rpcRes = await stub.callRpc("title_test", {
    samplePrompt: "Сделай автоматический контент-завод для соцсетей",
  });
  assert.deepEqual(rpcRes, { title: "Контент-завод" });

  const cliRes = await stub.runCli(["title", "thr_1", "--json"]);
  assert.equal(cliRes.exitCode, 0);
  assert.deepEqual(stub.regenerateCalls, ["thr_1"]);
  assert.deepEqual(JSON.parse(cliRes.stdout ?? "{}"), {
    threadId: "thr_1",
    title: "Плагин Swarm Board",
  });

  await stub.dispose();
});

test("thread.idle never steers /compact into a thread that became active before send", async () => {
  const staleIdle = makeThread("thr_race", {
    status: "idle",
    contextWindowUsage: { usedTokens: 450_000 },
  });
  const liveActive = makeThread("thr_race", {
    status: "active",
    contextWindowUsage: { usedTokens: 450_000 },
  });
  const stub = createStubBb({
    threads: { thr_race: liveActive },
    headCommandsByThread: {
      thr_race: [{ name: "compact", source: "command", origin: "builtin", argumentHint: null }],
    },
  });
  await plugin(stub.bb);

  await stub.emitIdle(staleIdle);
  assert.equal(stub.sendCalls.length, 0);
  assert.equal(stub.compactCalls.length, 0);
  assert.equal(stub.kv.get("compact:thr_race"), undefined);
  await stub.dispose();
});

test("thread.active during settle window cancels pending auto-compact", async () => {
  const thr = makeThread("thr_settle", {
    status: "idle",
    contextWindowUsage: { usedTokens: 450_000 },
  });
  const stub = createStubBb({
    threads: { thr_settle: thr },
    headCommandsByThread: {
      thr_settle: [{ name: "compact", source: "command", origin: "builtin", argumentHint: null }],
    },
  });
  await plugin(stub.bb);

  const idlePromise = stub.emitIdle(thr);
  await new Promise((resolve) => setTimeout(resolve, 25));
  await stub.emitActive({ ...thr, status: "active" });
  await idlePromise;

  assert.equal(stub.sendCalls.length, 0);
  assert.equal(stub.kv.get("compact:thr_settle"), undefined);
  await stub.dispose();
});

test("already_active conflict on mode:start send skips without poisoning cooldown", async () => {
  const thr = makeThread("thr_conflict", {
    status: "idle",
    contextWindowUsage: { usedTokens: 450_000 },
  });
  const conflictErr = Object.assign(new Error("Thread is already active"), {
    details: { reason: "already_active" },
  });
  const stub = createStubBb({
    threads: { thr_conflict: thr },
    headCommandsByThread: {
      thr_conflict: [{ name: "compact", source: "command", origin: "builtin", argumentHint: null }],
    },
    sendErrorOnce: conflictErr,
  });
  await plugin(stub.bb);

  // First idle hits last-millisecond already_active rejection from BB core.
  await stub.emitIdle(thr);
  assert.equal(stub.sendCalls.length, 1);
  assert.equal(stub.sendCalls[0]?.mode, "start");
  assert.equal(stub.kv.get("compact:thr_conflict"), undefined);

  // Next genuine idle compacts immediately (cooldown was NOT poisoned).
  await stub.emitIdle(thr);
  assert.equal(stub.sendCalls.length, 2);
  assert.equal(stub.sendCalls[1]?.mode, "start");
  assert.ok(stub.kv.get("compact:thr_conflict"));
  await stub.dispose();
});

import assert from "node:assert/strict";
import test from "node:test";
import {
  buildShortTitlePromptFromTask,
  cleanShortTitle,
  isThreadTitlePrompt,
  rewriteAiPromptForShortTitle,
} from "../short-titles.ts";

const SAMPLE_BB_TITLE_PROMPT = `You create concise titles for coding tasks.
Reply with only the title: short, clear, sentence case, in the same language as the task. Keep it under about 40 characters; for scripts that do not separate words with spaces, that is roughly 20 characters. Summarize the task in your own words instead of copying its text. No quotes, no trailing punctuation, no explanation.

Consider the user's intent when titling to make it useful. For instance, if they detail specific tools to use to solve a problem, it is the problem that should be the title, not the tools that should be used.

The prompt invokes these commands or skills: /plan. They name how the work is carried out, so title the work they are applied to. When the prompt names nothing else, title what the invoked command itself does.

Task:
Сделай разработку и визуализацию плагина Swarm Board для отображения агентов

Later messages from the user that refine or redirect the task, oldest first. Title the task as it stands after them:
- Add a settings toggle

Write the title in the language the task's sentences are written in, keeping product names, code identifiers, commands, and quoted words as written.`;

const SAMPLE_COMMIT_PROMPT = `Write a concise git commit message for the following diff.
Changed files:
- server.ts`;

test("isThreadTitlePrompt recognizes BB generate-thread-metadata prompts and ignores others", () => {
  assert.equal(isThreadTitlePrompt(SAMPLE_BB_TITLE_PROMPT), true);
  assert.equal(isThreadTitlePrompt(SAMPLE_COMMIT_PROMPT), false);
  assert.equal(isThreadTitlePrompt("Random prompt with Task: inside"), false);
});

test("rewriteAiPromptForShortTitle rewrites BB title prompts with positive goal framing and passes commit prompts untouched", () => {
  assert.equal(rewriteAiPromptForShortTitle(SAMPLE_COMMIT_PROMPT, 3), SAMPLE_COMMIT_PROMPT);

  const rewritten = rewriteAiPromptForShortTitle(SAMPLE_BB_TITLE_PROMPT, 3);
  assert.notEqual(rewritten, SAMPLE_BB_TITLE_PROMPT);
  assert.ok(!rewritten.includes("Keep it under about 40 characters"));
  assert.ok(rewritten.includes("1 to 3"));
  assert.ok(rewritten.includes("core essence"));
  assert.ok(rewritten.includes("Сделай разработку и визуализацию плагина Swarm Board для отображения агентов"));
  assert.ok(rewritten.includes("Later messages from the user"));
  assert.ok(rewritten.includes("/plan"));
});

test("buildShortTitlePromptFromTask uses positive framing without prohibition lists", () => {
  const prompt = buildShortTitlePromptFromTask("Оптимизация использования RAM вместо swap", 2);
  assert.ok(prompt.includes("1 to 2"));
  assert.ok(prompt.includes("Оптимизация использования RAM вместо swap"));
  assert.ok(prompt.includes("Контент-завод"));
  assert.equal(/\b(?:no quotes|no explanation|no trailing|drop generic|never|avoid|don't)\b/iu.test(prompt), false);
});

test("cleanShortTitle unwraps think blocks, labels, quotes, and punctuation without slicing model words", () => {
  assert.equal(
    cleanShortTitle('<think>reasoning</think>\nTitle: «Контент-завод».'),
    "Контент-завод",
  );
  assert.equal(cleanShortTitle('"Плагин Swarm Board"!'), "Плагин Swarm Board");
  assert.equal(cleanShortTitle("Giga AM4 транскрибация"), "Giga AM4 транскрибация");
  assert.equal(
    cleanShortTitle("  Мониторинг квот Antigravity Codex  "),
    "Мониторинг квот Antigravity Codex",
  );
});

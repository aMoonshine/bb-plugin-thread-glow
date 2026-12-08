export const SHORT_TITLE_SERVICE_ID = "short-titles";
export const SHORT_TITLE_DISPLAY_NAME = "Thread Glow · Short Titles";

const BB_TITLE_PROMPT_HEADER = "You create concise titles for coding tasks.";
const INVOKED_COMMANDS_RE = /The prompt invokes these commands or skills:\s*([^\n.]+)/u;
const LANGUAGE_FOOTER_RE = /\n+Write the title in the language the task's sentences are written in[\s\S]*$/u;

const THINK_BLOCK_RE = /<think>[\s\S]*?<\/think>/giu;
const LEADING_LABEL_RE = /^(?:title|thread title|название|заголовок)\s*:\s*/iu;
const TRAILING_PUNCT_RE = /[.!?:;,\-—]+$/u;

function stripOuterQuotes(text: string): string {
  const trimmed = text.trim();
  const pairs: ReadonlyArray<readonly [string, string]> = [
    ['"', '"'],
    ["'", "'"],
    ["`", "`"],
    ["«", "»"],
    ["“", "”"],
  ];
  for (const [open, close] of pairs) {
    if (trimmed.length >= 2 && trimmed.startsWith(open) && trimmed.endsWith(close)) {
      return trimmed.slice(open.length, trimmed.length - close.length).trim();
    }
  }
  return trimmed;
}

/** Checks whether an incoming `complete()` prompt came from BB's thread title generator. */
export function isThreadTitlePrompt(prompt: string): boolean {
  return prompt.includes(BB_TITLE_PROMPT_HEADER) && /(?:^|\n)Task:\r?\n/u.test(prompt);
}

/** Extracts the `Task:` body (including follow-ups/current title) and optional invoked commands from BB's prompt. */
export function extractTitleTaskContext(prompt: string): {
  taskSection: string;
  invokedCommands: string | null;
} {
  const invokedMatch = INVOKED_COMMANDS_RE.exec(prompt);
  const invokedCommands = invokedMatch?.[1]?.trim() || null;

  const taskMarker = prompt.search(/(?:^|\n)Task:\r?\n/u);
  if (taskMarker === -1) {
    return { taskSection: prompt.trim(), invokedCommands };
  }
  const afterHeader = prompt.slice(taskMarker).replace(/^\r?\n?Task:\r?\n/u, "");
  const taskSection = afterHeader.replace(LANGUAGE_FOOTER_RE, "").trim();
  return { taskSection, invokedCommands };
}

/** Builds a positively framed prompt describing the desired 1..maxWords outcome. */
export function buildShortTitlePromptFromTask(
  taskBlock: string,
  maxWords: number,
  invokedCommands: string | null = null,
): string {
  const limit = Math.max(1, Math.min(5, Math.trunc(maxWords)));
  const lines = [
    `You create concise, high-signal titles for coding and workspace threads in 1 to ${limit} words.`,
    "Your title gives the user an instant glanceable summary of the core essence of the work in the thread or the project name.",
    `Aim for 1 to ${limit} concrete, meaningful words (typically 2 words when clear) in natural noun-phrase form that directly name the project, system, feature, bug, or topic.`,
    "Return the title as plain text in sentence case, ready to display directly in a sidebar row, written in the same language as the task's sentences while preserving product names, libraries, code identifiers, and commands as written.",
    "",
    "Examples of clear, essence-first titles:",
    "- Разработка и визуализация плагина Swarm Board для отображения агентов -> Плагин Swarm Board",
    "- Настройка автоматического контент-завода для соцсетей -> Контент-завод",
    "- Оценка Giga AM4 для транскрибации -> Giga AM4 транскрибация",
    "- Добавить отображение лимитов антигравити -> Лимиты Antigravity",
    "- Поднять на сервере пайплайн trade-view и проверить метрики -> Trade View пайплайн",
    "- Implement OAuth login flow for web dashboard -> OAuth login flow",
  ];

  if (invokedCommands) {
    lines.push(
      "",
      `Invoked commands or skills: ${invokedCommands}. Name the concrete work or project those commands are applied to.`,
    );
  }

  lines.push(
    "",
    "Task:",
    taskBlock.trim(),
    "",
    `Output the final 1 to ${limit}-word title in the same language as the task's sentences.`,
  );

  return lines.join("\n");
}

/** Rewrites BB's thread title prompt to describe a 1..maxWords essence-first outcome; leaves other prompts unchanged. */
export function rewriteAiPromptForShortTitle(prompt: string, maxWords: number): string {
  if (!isThreadTitlePrompt(prompt)) {
    return prompt;
  }
  const { taskSection, invokedCommands } = extractTitleTaskContext(prompt);
  return buildShortTitlePromptFromTask(taskSection, maxWords, invokedCommands);
}

/** Unwraps transport artifacts (think blocks, outer quotes, label prefixes, trailing punctuation) without slicing words. */
export function cleanShortTitle(raw: string): string {
  const withoutThink = raw.replace(THINK_BLOCK_RE, " ");
  const firstLine =
    withoutThink
      .split(/\r?\n/u)
      .map((line) => line.trim())
      .find((line) => line.length > 0) ?? "";

  let cleaned = firstLine.replace(LEADING_LABEL_RE, "").trim();
  let previous = "";
  while (cleaned !== previous) {
    previous = cleaned;
    cleaned = stripOuterQuotes(cleaned).replace(TRAILING_PUNCT_RE, "").trim();
  }
  return cleaned;
}

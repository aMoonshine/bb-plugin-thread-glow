export const SHORT_TITLE_SERVICE_ID = "short-titles";
export const SHORT_TITLE_DISPLAY_NAME = "Thread Glow · Short Titles";
export const DEFAULT_SHORT_TITLE_MAX_CHARS = 20;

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

function clampWordLimit(maxWords: number): number {
  return Math.max(1, Math.min(5, Math.trunc(maxWords)));
}

function clampCharLimit(maxChars: number): number {
  return Math.max(12, Math.min(40, Math.trunc(maxChars)));
}

/** Counts whitespace-separated words in a title. */
export function countTitleWords(title: string): number {
  const trimmed = title.trim();
  return trimmed.length === 0 ? 0 : trimmed.split(/\s+/u).length;
}

/** Checks whether a generated title exceeds the configured word or character budget. */
export function exceedsShortTitleBudget(
  title: string,
  maxWords: number,
  maxChars: number = DEFAULT_SHORT_TITLE_MAX_CHARS,
): boolean {
  const trimmed = title.trim();
  if (trimmed.length === 0) return false;
  return countTitleWords(trimmed) > clampWordLimit(maxWords) || trimmed.length > clampCharLimit(maxChars);
}

/** Builds a positively framed prompt describing the desired word and character budget. */
export function buildShortTitlePromptFromTask(
  taskBlock: string,
  maxWords: number,
  invokedCommands: string | null = null,
  maxChars: number = DEFAULT_SHORT_TITLE_MAX_CHARS,
): string {
  const wordLimit = clampWordLimit(maxWords);
  const charLimit = clampCharLimit(maxChars);
  const lines = [
    `You create ultra-concise, high-signal titles for coding and workspace threads in 1 to ${wordLimit} words and at most ${charLimit} characters total (including spaces).`,
    "Your title fits completely inside a narrow sidebar row without clipping, giving an instant glanceable summary of the core essence or project name.",
    `Prefer 2 short, concrete words (or 1 word when self-explanatory) that directly name the project, system, feature, bug, or topic within ${charLimit} characters.`,
    "Return the title as plain text in sentence case, written in the same language as the task's sentences while preserving product names, libraries, code identifiers, and commands as written.",
    "",
    "Examples of crisp, sidebar-fitting titles:",
    "- Оптимизация анимаций на сайте Сосны -> Анимация Сосны",
    "- Разработка и визуализация плагина Swarm Board для отображения агентов -> Swarm Board",
    "- Фикс публикации плагина в ББ Маркетплейс -> Фикс ББ Маркетплейс",
    "- Настройка автоматического контент-завода для соцсетей -> Контент-завод",
    "- Добавить отображение лимитов антигравити -> Лимиты Antigravity",
    "- Implement OAuth login flow for web dashboard -> OAuth login",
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
    `Output the final 1 to ${wordLimit}-word title (at most ${charLimit} characters) in the same language as the task's sentences.`,
  );

  return lines.join("\n");
}

/** Builds a compact follow-up prompt to condense an over-budget draft title while keeping its essence. */
export function buildShortTitleCondensePrompt(
  draftTitle: string,
  taskBlock: string,
  maxWords: number,
  maxChars: number = DEFAULT_SHORT_TITLE_MAX_CHARS,
): string {
  const wordLimit = clampWordLimit(maxWords);
  const charLimit = clampCharLimit(maxChars);
  return [
    `Shorten this sidebar thread title to 1 to ${wordLimit} words and at most ${charLimit} characters total (including spaces), preserving the core project or subject.`,
    `Draft title (${draftTitle.trim().length} chars): ${draftTitle.trim()}`,
    `Task context: ${taskBlock.trim().slice(0, 300)}`,
    `Output only the final shortened title in the same language, within ${charLimit} characters.`,
  ].join("\n");
}

/** Rewrites BB's thread title prompt to describe a compact essence-first outcome; leaves other prompts unchanged. */
export function rewriteAiPromptForShortTitle(
  prompt: string,
  maxWords: number,
  maxChars: number = DEFAULT_SHORT_TITLE_MAX_CHARS,
): string {
  if (!isThreadTitlePrompt(prompt)) {
    return prompt;
  }
  const { taskSection, invokedCommands } = extractTitleTaskContext(prompt);
  return buildShortTitlePromptFromTask(taskSection, maxWords, invokedCommands, maxChars);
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

import { loadCharacters } from "./character-storage";
import {
  loadApiConfigs,
  loadBindingConfig,
  loadPresets,
  loadWorldBooks,
  resolveBinding,
  resolveUserIdentity,
} from "./settings-storage";
import type { ApiConfig, PresetConfig, WorldBookConfig } from "./settings-types";
import { assemblePromptPayload, type LLMMessage } from "./llm-prompt-assembler";
import { sendLLMRequestPreferStream, ChatEngineError } from "./chat-engine";
import { loadMemoryConfig } from "./memory-storage";
import { retrieveCoreMemoriesForPrompt, retrieveMemoriesForPrompt } from "./memory-service";
import { formatCoreMemories, formatLongTermMemories } from "./memory-injector";
import type { ChatMessage } from "./chat-storage";
import type { ExtraChapter, ExtraWork } from "./extra-types";
import { getExtraWordTier } from "./extra-types";

/** 番外小剧场 —— 提示词拼装 + 生成（复用 float 的预设 / 世界书 / 记忆 / 角色 API） */

export type ExtraPresetOption = { id: string; name: string; promptCount: number };
export type ExtraWorldBookOption = { id: string; name: string; entryCount: number };
export type ExtraApiOption = { id: string; name: string; model: string };

export function listExtraPresetOptions(): ExtraPresetOption[] {
  return loadPresets().map((preset) => ({
    id: preset.id,
    name: preset.name || "未命名预设",
    promptCount: (preset.prompts || []).filter((prompt) => !prompt.marker).length,
  }));
}

export function listExtraWorldBookOptions(): ExtraWorldBookOption[] {
  return loadWorldBooks().map((book) => ({
    id: book.id,
    name: book.name || "未命名世界书",
    entryCount: (book.entries || []).length,
  }));
}

export function listExtraApiOptions(): ExtraApiOption[] {
  return loadApiConfigs().map((config) => ({
    id: config.id,
    name: config.name || config.provider || "API",
    model: config.defaultModel || "",
  }));
}

function resolveCharacter(characterId: string) {
  const character = loadCharacters().find((item) => item.id === characterId);
  if (!character) throw new ChatEngineError("找不到这个角色卡。");
  return character;
}

/** 预设：按作品配置选择（不选就用角色「剧情」绑定，再退回内置）。 */
function resolveExtraPreset(characterId: string, presetId: string | null | undefined): PresetConfig | null {
  const presets = loadPresets();
  if (presetId) {
    const chosen = presets.find((preset) => preset.id === presetId);
    if (chosen) return chosen;
  }
  const bindings = loadBindingConfig();
  const slot = resolveBinding(bindings, characterId, "story");
  if (slot.presetId) {
    const bound = presets.find((preset) => preset.id === slot.presetId);
    if (bound) return bound;
  }
  return presets.find((preset) => preset.builtIn) ?? presets[0] ?? null;
}

function resolveExtraWorldBooks(work: ExtraWork): WorldBookConfig[] {
  let ids = work.config.worldBookIds;
  if (ids == null) {
    // 没单独选 → 跟随角色「剧情」绑定里的世界书
    const bindings = loadBindingConfig();
    const slot = resolveBinding(bindings, work.characterId, "story");
    ids = slot.worldBookIds || [];
  }
  if (!Array.isArray(ids) || ids.length === 0) return [];
  const all = loadWorldBooks();
  return ids
    .map((id) => all.find((book) => book.id === id))
    .filter(Boolean) as WorldBookConfig[];
}

/** 独立 API 优先；否则用角色「剧情」绑定的 API。 */
function resolveExtraApi(characterId: string, apiConfigId: string | null | undefined): ApiConfig {
  const apis = loadApiConfigs();
  if (apiConfigId) {
    const chosen = apis.find((config) => config.id === apiConfigId);
    if (chosen) return chosen;
  }
  const bindings = loadBindingConfig();
  const slot = resolveBinding(bindings, characterId, "story");
  const bound = slot.apiConfigId ? apis.find((config) => config.id === slot.apiConfigId) : null;
  if (bound) return bound;
  const character = resolveCharacter(characterId);
  throw new ChatEngineError(`还没给 ${character.name} 绑定「剧情」API：去 设置 → 绑定管理 → 剧情 配一个，或在番外设置里单独选一个 API。`);
}

/** 按作品配置裁剪预设条目（标记条目保持原样，否则聊天历史插槽会丢）。 */
function filterPresetPrompts(preset: PresetConfig, selectedPromptIds: string[] | null | undefined): PresetConfig {
  if (!selectedPromptIds) return preset;
  const selected = new Set(selectedPromptIds);
  const prompts = (preset.prompts || []).map((prompt) => {
    if (prompt.marker) return prompt;
    return { ...prompt, enabled: selected.has(prompt.identifier) };
  });
  const promptOrder = preset.prompt_order?.map((entry) => {
    const prompt = (preset.prompts || []).find((item) => item.identifier === entry.identifier);
    if (prompt?.marker) return entry;
    return { ...entry, enabled: selected.has(entry.identifier) };
  });
  return { ...preset, prompts, ...(promptOrder ? { prompt_order: promptOrder } : {}) } as PresetConfig;
}

function filterWorldBookEntries(book: WorldBookConfig, entryIds: string[] | undefined): WorldBookConfig {
  if (!entryIds) return book;
  const allow = new Set(entryIds);
  return { ...book, entries: (book.entries || []).filter((entry) => allow.has(entry.uid)) };
}

function countProseChars(text: string): number {
  return text.replace(/\s+/g, "").length;
}

function buildTaskInstruction(work: ExtraWork, characterName: string, userName: string, requirement: string, isFirst: boolean, existingText?: string): string {
  const tier = getExtraWordTier(work.config.wordTier);
  const lines: string[] = [];
  lines.push("【番外小剧场 · 本次任务】");
  lines.push(`角色：${characterName}；我：${userName}`);
  lines.push(`番外要求：${requirement.trim() || "（没有额外要求，顺着角色和设定开始）"}`);
  if (tier.min > 0) {
    lines.push(`本节篇幅：${tier.label}（尽量写到 ${tier.min} 字以上，${tier.max} 字以内）`);
  } else {
    lines.push("本节篇幅：不限字数，写到你认为合适的长度");
  }
  if (isFirst) {
    lines.push("这是这篇番外的第一节，请从开头写起。");
  } else if (existingText) {
    lines.push(`这是续写。前文已经写了 ${countProseChars(existingText)} 字，请直接接着往下写，不要重复前文，也不要重新交代背景。`);
  }
  lines.push("【输出要求】");
  lines.push("1. 直接输出番外正文，不要任何解释、前言、客套话（不要写「好的」「以下是…」）。");
  lines.push("2. 自然段叙述，可以分段，允许 Markdown。");
  lines.push("3. 不要输出 <summary>、JSON、代码块包裹或额外说明。");
  return lines.join("\n");
}

function buildTopUpInstruction(work: ExtraWork, currentChars: number): string {
  const tier = getExtraWordTier(work.config.wordTier);
  return [
    "【继续补足】",
    `当前正文只有约 ${currentChars} 字，距离 ${tier.label} 还差不少。`,
    `请直接接着上文继续写（不要重写、不要重复、不要总结），补到至少 ${tier.min} 字。只输出续写的新内容。`,
  ].join("\n");
}

function toHistoryMessages(work: ExtraWork, chapters: ExtraChapter[]): ChatMessage[] {
  const history: ChatMessage[] = [];
  for (const chapter of chapters) {
    const stamp = chapter.createdAt || new Date().toISOString();
    history.push({
      id: `${chapter.id}_req`,
      sessionId: work.id,
      role: "user",
      content: chapter.requirement?.trim() || "（开始这一节番外）",
      status: "sent",
      createdAt: stamp,
    });
    history.push({
      id: `${chapter.id}_body`,
      sessionId: work.id,
      role: "assistant",
      content: chapter.content || "",
      status: "sent",
      createdAt: stamp,
    });
  }
  return history;
}

async function buildExtraMessages(
  work: ExtraWork,
  chapters: ExtraChapter[],
  requirement: string
): Promise<{ messages: LLMMessage[]; preset: PresetConfig | null; apiConfig: ApiConfig }> {
  const character = resolveCharacter(work.characterId);
  const userIdentity = resolveUserIdentity(work.characterId, "story") ?? resolveUserIdentity();
  const apiConfig = resolveExtraApi(work.characterId, work.config.apiConfigId);
  const basePreset = resolveExtraPreset(work.characterId, work.config.presetId);
  const preset = basePreset ? filterPresetPrompts(basePreset, work.config.presetPromptIds) : null;
  const worldBooks = resolveExtraWorldBooks(work).map((book) =>
    filterWorldBookEntries(book, work.config.worldBookEntryIds?.[book.id])
  );

  let coreMemories = "";
  let longTermMemories = "";
  if (work.config.memoryEnabled !== false) {
    const memConfig = loadMemoryConfig();
    const [memories, core] = await Promise.all([
      retrieveMemoriesForPrompt(work.characterId, "", memConfig).catch(() => null),
      retrieveCoreMemoriesForPrompt(work.characterId, memConfig).catch(() => null),
    ]);
    coreMemories = core ? formatCoreMemories(core) : "";
    longTermMemories = memories ? formatLongTermMemories(memories) : "";
  }

  const history = toHistoryMessages(work, chapters);
  const messages: LLMMessage[] = assemblePromptPayload({
    character,
    history,
    preset,
    worldBooks,
    regexes: [],
    userIdentity,
    appId: "story",
    appTags: ["story"],
    coreMemories,
    longTermMemories,
    activateAllWorldBooks: true,
  });

  const existingText = chapters.map((chapter) => chapter.content).join("\n");
  messages.push({
    role: "user",
    content: buildTaskInstruction(work, character.name, userIdentity?.name || "用户", requirement, chapters.length === 0, existingText),
  });
  return { messages, preset, apiConfig };
}

export type ExtraGenerateResult = {
  content: string;
  model: string;
  presetName: string;
};

/**
 * 生成下一节番外（或第一节）。字数不足时（档位有下限 + 开了自动补足）最多补写 2 次。
 */
export async function generateExtraChapter(
  work: ExtraWork,
  chapters: ExtraChapter[],
  requirement: string,
  options?: { signal?: AbortSignal; onProgress?: (text: string) => void }
): Promise<ExtraGenerateResult> {
  const character = resolveCharacter(work.characterId);
  const { messages, preset, apiConfig } = await buildExtraMessages(work, chapters, requirement);
  const userIdentity = resolveUserIdentity(work.characterId, "story") ?? resolveUserIdentity();
  const meta = { characterName: character.name, userName: userIdentity?.name || "用户" };

  let content = await sendLLMRequestPreferStream(apiConfig, preset, messages, [], meta, {
    skipOutputRegex: true,
    includeReasoning: true,
    appId: "story",
    appTags: ["story"],
    signal: options?.signal,
  });
  content = (content || "").trim();
  options?.onProgress?.(content);

  const tier = getExtraWordTier(work.config.wordTier);
  if (work.config.autoTopUp !== false && tier.min > 0) {
    let rounds = 0;
    while (countProseChars(content) < tier.min && rounds < 2) {
      rounds += 1;
      if (options?.signal?.aborted) break;
      const topUpMessages: LLMMessage[] = [
        ...messages,
        { role: "assistant", content },
        { role: "user", content: buildTopUpInstruction(work, countProseChars(content)) },
      ];
      try {
        const extra = await sendLLMRequestPreferStream(apiConfig, preset, topUpMessages, [], meta, {
          skipOutputRegex: true,
          includeReasoning: true,
          appId: "story",
          appTags: ["story"],
          signal: options?.signal,
        });
        const piece = (extra || "").trim();
        if (!piece) break;
        content = `${content}\n\n${piece}`;
        options?.onProgress?.(content);
      } catch (error) {
        if (options?.signal?.aborted) break;
        console.warn("[ExtraTheatre] 自动补足失败，保留已有内容：", error);
        break;
      }
    }
  }

  return {
    content,
    model: apiConfig.defaultModel || "",
    presetName: preset?.name || "默认预设",
  };
}

import { loadCharacters } from "./character-storage";
import {
  getCharacterBinding,
  loadApiConfigs,
  loadBindingConfig,
  loadPresets,
  loadUserIdentities,
  loadWorldBooks,
  resolveBinding,
} from "./settings-storage";
import type { ApiConfig, BindingSlot, PresetConfig, WorldBookConfig } from "./settings-types";
import { assemblePromptPayload, type LLMMessage } from "./llm-prompt-assembler";
import { sendLLMRequestPreferStream, ChatEngineError, stripPresetTexts, stripOnlineThinkingTag } from "./chat-engine";
import { loadMemoryConfig } from "./memory-storage";
import { prepareShortTermContext } from "./short-term-assembler";
import { buildCalendarScheduleMarker, getCurrentCalendarScheduleForPrompt } from "./calendar-storage";
import { getWeekStartIso } from "./calendar-utils";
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

export type ExtraResolvedContextInfo = {
  presetName: string;
  promptEnabledCount: number;
  worldBookNames: string[];
  worldBookCount: number;
  characterName: string;
  characterCardChars: number;
};

/** 给 UI 展示「这一篇实际会用什么」：预设 / 世界书 / 角色卡（真实解析结果，不是写死的文字） */
export function describeExtraContext(work: ExtraWork): ExtraResolvedContextInfo {
  const character = loadCharacters().find((item) => item.id === work.characterId) || null;
  const basePreset = resolveExtraPreset(work.characterId, work.config.presetId);
  const preset = basePreset ? filterPresetPrompts(basePreset, work.config.presetPromptIds) : null;
  const worldBooks = resolveExtraWorldBooks(work);
  const cardText = `${character?.persona || ""}${character?.personality || ""}`.replace(/\s+/g, "");
  const promptEnabledCount = preset
    ? (preset.prompts || []).filter((prompt) => !prompt.marker && isPromptEnabledForDisplay(preset, prompt)).length
    : 0;
  return {
    presetName: preset?.name || "无预设（内置兜底）",
    promptEnabledCount,
    worldBookNames: worldBooks.map((book) => book.name || "未命名世界书"),
    worldBookCount: worldBooks.length,
    characterName: character?.name || "角色",
    characterCardChars: cardText.length,
  };
}

function isPromptEnabledForDisplay(preset: PresetConfig, prompt: { identifier: string; enabled?: boolean }): boolean {
  const orderEntry = preset.prompt_order?.find((entry) => entry.identifier === prompt.identifier);
  if (orderEntry) return orderEntry.enabled;
  return prompt.enabled !== false;
}

function resolveExtraUserIdentity(characterId: string) {
  const identities = loadUserIdentities();
  if (identities.length === 0) return null;
  const slot = resolveExtraFollowSlot(characterId);
  if (slot.userIdentityId) {
    const hit = identities.find((item) => item.id === slot.userIdentityId);
    if (hit) return hit;
  }
  return identities[0];
}

function resolveCharacter(characterId: string) {
  const character = loadCharacters().find((item) => item.id === characterId);
  if (!character) throw new ChatEngineError("找不到这个角色卡。");
  return character;
}

/**
 * 「跟随角色」的绑定解析（番外要跟聊天用同一套预设/世界书）：
 * 优先级＝角色自己（角色默认层）> 角色「聊天」应用绑定 > 角色「剧情」应用绑定 > 全局应用绑定 > 全局默认。
 * 世界书按「叠加」处理：各层启用过的都并进来（和绑定管理一致）。
 */
function resolveExtraFollowSlot(characterId: string): BindingSlot {
  const bindings = loadBindingConfig();
  const global = bindings.globalDefaults || {};
  const charBinding = getCharacterBinding(bindings, characterId);
  const charDefaults = charBinding.defaults || {};
  const chatOverride = charBinding.appOverrides?.chat;
  const storyOverride = charBinding.appOverrides?.story;
  const chatGlobal = bindings.appDefaults?.chat;
  const storyGlobal = bindings.appDefaults?.story;

  const presetId = charDefaults.presetId
    || chatOverride?.presetId || storyOverride?.presetId
    || chatGlobal?.presetId || storyGlobal?.presetId
    || global.presetId;
  const apiConfigId = charDefaults.apiConfigId
    || chatOverride?.apiConfigId || storyOverride?.apiConfigId
    || chatGlobal?.apiConfigId || storyGlobal?.apiConfigId
    || global.apiConfigId;
  const userIdentityId = charDefaults.userIdentityId
    || chatOverride?.userIdentityId || storyOverride?.userIdentityId
    || chatGlobal?.userIdentityId || storyGlobal?.userIdentityId
    || global.userIdentityId;
  const worldBookIds: string[] = [];
  for (const ids of [
    global.worldBookIds,
    charDefaults.worldBookIds,
    chatGlobal?.worldBookIds,
    chatOverride?.worldBookIds,
    storyGlobal?.worldBookIds,
    storyOverride?.worldBookIds,
  ]) {
    if (!Array.isArray(ids)) continue;
    for (const id of ids) {
      if (id && !worldBookIds.includes(id)) worldBookIds.push(id);
    }
  }
  return {
    presetId,
    apiConfigId,
    userIdentityId,
    worldBookIds: worldBookIds.length > 0 ? worldBookIds : undefined,
  };
}

/** 预设：按作品配置选择（不选就用角色「剧情」绑定，再退回内置）。 */
function resolveExtraPreset(characterId: string, presetId: string | null | undefined): PresetConfig | null {
  const presets = loadPresets();
  if (presetId) {
    const chosen = presets.find((preset) => preset.id === presetId);
    if (chosen) return chosen;
  }
  const slot = resolveExtraFollowSlot(characterId);
  if (slot.presetId) {
    const bound = presets.find((preset) => preset.id === slot.presetId);
    if (bound) return bound;
  }
  return presets.find((preset) => preset.builtIn) ?? presets[0] ?? null;
}

function resolveExtraWorldBooks(work: ExtraWork): WorldBookConfig[] {
  let ids = work.config.worldBookIds;
  if (ids == null) {
    // 没单独选 → 跟随角色绑定的世界书（角色默认 + 剧情 App 层）
    const slot = resolveExtraFollowSlot(work.characterId);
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
  const slot = resolveExtraFollowSlot(characterId);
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

/** 去掉模型吐到正文里的思维链标签（<think>/<thinking>/<thought>，含未闭合残片）和预设 strip_texts */
function cleanExtraOutput(text: string, preset: PresetConfig | null): string {
  let out = stripPresetTexts(text || "", preset);
  for (const tag of ["thinking", "thought", "think"]) {
    out = stripOnlineThinkingTag(out, tag);
  }
  const lower = out.toLowerCase();
  let cutAt = -1;
  for (const tag of ["<think>", "<thinking>", "<thought>"]) {
    const idx = lower.indexOf(tag);
    if (idx >= 0 && (cutAt < 0 || idx < cutAt)) cutAt = idx;
  }
  if (cutAt >= 0) out = out.slice(0, cutAt);
  return out.trim();
}

function countProseChars(text: string): number {
  return text.replace(/\s+/g, "").length;
}

function buildSummariesBlock(work: ExtraWork): string[] {
  const summaries = work.summaries || [];
  if (summaries.length === 0) return [];
  const lines: string[] = [];
  const hundreds = [...summaries].filter((item) => item.kind === "hundred").sort((a, b) => a.upTo - b.upTo);
  const tens = [...summaries].filter((item) => item.kind === "ten").sort((a, b) => a.upTo - b.upTo);
  if (hundreds.length > 0) {
    lines.push("【前情大总结】");
    lines.push(hundreds[hundreds.length - 1].content.slice(0, 4000));
  }
  const recentTens = tens.slice(-3);
  if (recentTens.length > 0) {
    lines.push("【前情十节摘要】");
    for (const item of recentTens) lines.push(`（到第 ${item.upTo} 节）${item.content}`);
  }
  return lines;
}

function buildTaskInstruction(work: ExtraWork, characterName: string, userName: string, requirement: string, isFirst: boolean, existingText?: string): string {
  const tier = getExtraWordTier(work.config.wordTier);
  const isHtml = work.mode === "html";
  const lines: string[] = [];
  lines.push("【番外小剧场 · 本次任务】");
  lines.push(`角色：${characterName}；我：${userName}`);
  lines.push(`番外要求：${requirement.trim() || "（没有额外要求，顺着角色和设定开始）"}`);
  if (isHtml) {
    lines.push("本节篇幅：HTML 作品（交互页面/视觉小说页/小游戏页），不按字数要求，做到完整可运行、好看即可");
  } else if (tier.min > 0) {
    lines.push(`本节篇幅：${tier.label}（尽量写到 ${tier.min} 字以上，${tier.max} 字以内）`);
  } else {
    lines.push("本节篇幅：不限字数，写到你认为合适的长度");
  }
  if (isFirst) {
    lines.push("这是这篇番外的第一节，请从开头写起。");
  } else if (existingText) {
    lines.push(`这是续写。前文已经写了 ${countProseChars(existingText)} 字，请直接接着往下写，不要重复前文，也不要重新交代背景。`);
  }
  lines.push(...buildSummariesBlock(work));
  lines.push("【输出要求】");
  if (isHtml) {
    lines.push("1. 直接输出一个完整、可独立运行的 HTML 文档（从 <!doctype html> 开始，到 </html> 结束），不要用 ``` 代码块包裹，不要任何解释文字。");
    lines.push("2. <style> 和 <script> 写内联在文档里，做移动端适配（viewport、max-width、适配手机屏）。");
    lines.push("3. 可以加 CSS 动画、渐变、点击/翻页/选项等交互，但不能引用外部不存在的脚本或图片（可用 emoji / 内联 SVG / 纯 CSS 画）。");
    lines.push("4. 这是第 " + (isFirst ? "1" : "后续") + " 节，接着前文的进度继续做新的页面或新的一章即可。");
  } else {
    lines.push("1. 直接输出番外正文，不要任何解释、前言、客套话（不要写「好的」「以下是…」）。");
    lines.push("2. 自然段叙述，可以分段，允许 Markdown。");
    lines.push("3. 不要输出 <summary>、JSON、代码块包裹或额外说明。");
  }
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
      content: cleanExtraOutput(chapter.content || "", null),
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
  const userIdentity = resolveExtraUserIdentity(work.characterId);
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
  const { recentBlocks, truncatedHistory, wbActivationContext, unifiedRecentItems } = prepareShortTermContext(
    work.characterId,
    "story",
    { userName: userIdentity?.name ?? "用户", history }
  );
  const now = new Date();
  const messages: LLMMessage[] = assemblePromptPayload({
    character,
    history: truncatedHistory,
    preset,
    worldBooks,
    regexes: [],
    userIdentity,
    appId: "story",
    appTags: ["story", "chat", "text"],
    coreMemories,
    longTermMemories,
    worldBookActivationContext: wbActivationContext,
    recentBlocks,
    unifiedRecentItems,
    scheduleSummary: buildCalendarScheduleMarker("character", work.characterId, getWeekStartIso(now)),
    currentSchedule: getCurrentCalendarScheduleForPrompt("character", work.characterId, now),
    activateAllWorldBooks: true,
  });

  const existingText = chapters.map((chapter) => cleanExtraOutput(chapter.content || "", null)).join("\n");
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
  const userIdentity = resolveExtraUserIdentity(work.characterId);
  const meta = { characterName: character.name, userName: userIdentity?.name || "用户" };

  let content = await sendLLMRequestPreferStream(apiConfig, preset, messages, [], meta, {
    skipOutputRegex: true,
    includeReasoning: true,
    appId: "story",
    appTags: ["story"],
    signal: options?.signal,
  });
  content = cleanExtraOutput(content, preset);
  options?.onProgress?.(content);

  const tier = getExtraWordTier(work.config.wordTier);
  if (work.mode !== "html" && work.config.autoTopUp !== false && tier.min > 0) {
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
        const piece = cleanExtraOutput(extra, preset);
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


// ── 长番外的滚动摘要（每 10 节一条，每 100 节一条大总结）──

async function callExtraSummaryLlm(work: ExtraWork, prompt: string): Promise<string> {
  const character = resolveCharacter(work.characterId);
  const userIdentity = resolveExtraUserIdentity(work.characterId);
  const apiConfig = resolveExtraApi(work.characterId, work.config.apiConfigId);
  const basePreset = resolveExtraPreset(work.characterId, work.config.presetId);
  const preset = basePreset ? filterPresetPrompts(basePreset, work.config.presetPromptIds) : null;
  const messages: LLMMessage[] = [
    { role: "system", content: `你是番外《${work.title}》的摘要助手，只输出摘要正文，不要标题、不要解释。` },
    { role: "user", content: prompt },
  ];
  return sendLLMRequestPreferStream(apiConfig, preset, messages, [], {
    characterName: character.name,
    userName: userIdentity?.name || "用户",
  }, {
    skipOutputRegex: true,
    appId: "story",
    appTags: ["story"],
  });
}

export async function summarizeExtraChapters(
  work: ExtraWork,
  chapters: ExtraChapter[],
  kind: "ten" | "hundred"
): Promise<string> {
  if (kind === "ten") {
    const slice = chapters.slice(-10);
    const body = slice.map((chapter) => `【第 ${chapter.index} 节】\n${chapter.content.slice(0, 6000)}`).join("\n\n");
    const prompt = `请把下面这 10 节番外压缩成一条 200-300 字的剧情摘要：保留关键情节、人物关系变化、重要细节和未解线索，按先后顺序写。只输出摘要正文。\n\n${body}`;
    return cleanExtraOutput(await callExtraSummaryLlm(work, prompt), null);
  }
  const tens = (work.summaries || []).filter((item) => item.kind === "ten").sort((a, b) => a.upTo - b.upTo);
  const body = tens.map((item) => `（至第 ${item.upTo} 节）${item.content}`).join("\n\n");
  const prompt = `请把下面这部番外到目前为止的十节摘要汇总成一条 300-500 字的大总结：保留主线、人物关系、关键转折和未解伏笔。只输出总结正文。\n\n${body}`;
  return cleanExtraOutput(await callExtraSummaryLlm(work, prompt), null);
}

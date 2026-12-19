/** 番外小剧场（内置 App）—— 数据类型 */

export type ExtraWordTier = "2k" | "5k" | "10k" | "unlimited";

export type ExtraWordTierMeta = {
  id: ExtraWordTier;
  label: string;
  min: number;
  max: number;
  hint: string;
};

export const EXTRA_WORD_TIERS: ExtraWordTierMeta[] = [
  { id: "2k", label: "2000–5000 字", min: 2000, max: 5000, hint: "一口气中短篇" },
  { id: "5k", label: "5000–10000 字", min: 5000, max: 10000, hint: "标准番外" },
  { id: "10k", label: "10000–15000 字", min: 10000, max: 15000, hint: "长篇大章" },
  { id: "unlimited", label: "不限字数", min: 0, max: 0, hint: "让模型写到底，不自动补足" },
];

export function getExtraWordTier(id: ExtraWordTier | string | undefined): ExtraWordTierMeta {
  return EXTRA_WORD_TIERS.find((tier) => tier.id === id) ?? EXTRA_WORD_TIERS[1];
}

export type ExtraWorkConfig = {
  /** 用的预设；null = 角色绑定的那个预设（找不到就用内置） */
  presetId?: string | null;
  /** 只勾选预设里的这些条目；null = 按预设本身的启用开关走 */
  presetPromptIds?: string[] | null;
  /** 选中的世界书（整本）；null/undefined = 跟随角色「剧情」绑定的世界书；[] = 不带世界书 */
  worldBookIds?: string[] | null;
  /** 只读这些世界书条目（key: worldBookId → uid[]）；没配的书记为整本 */
  worldBookEntryIds?: Record<string, string[]> | null;
  /** 独立 API；null = 用角色「剧情」绑定的 API */
  apiConfigId?: string | null;
  wordTier: ExtraWordTier;
  /** 字数不足时自动补写（最多 2 次） */
  autoTopUp: boolean;
  /** 是否把 float 的记忆（核心+长期）带进提示词 */
  memoryEnabled: boolean;
};

export const DEFAULT_EXTRA_WORK_CONFIG: ExtraWorkConfig = {
  presetId: null,
  presetPromptIds: null,
  worldBookIds: null,
  worldBookEntryIds: null,
  apiConfigId: null,
  wordTier: "5k",
  autoTopUp: true,
  memoryEnabled: true,
};

export type ExtraGenerationMode = "prose" | "html";

/** 长番外的滚动摘要：kind ten = 每十节一条；kind hundred = 每百节大总结 */
export type ExtraSummary = {
  id: string;
  kind: "ten" | "hundred";
  /** 覆盖到第几节 */
  upTo: number;
  content: string;
  createdAt: string;
};

export type ExtraReadingTheme = {
  id: string;
  label: string;
  bg: string;
  panel: string;
  text: string;
  sub: string;
  border: string;
};

export const EXTRA_READING_THEMES: ExtraReadingTheme[] = [
  { id: "paper", label: "纸素笺", bg: "#f4f1ea", panel: "#fffdf8", text: "#3a3b3c", sub: "#8a8578", border: "#e6e0d2" },
  { id: "plain", label: "简白", bg: "#f2f3f5", panel: "#ffffff", text: "#2b2f36", sub: "#8a8f98", border: "#e3e5e9" },
  { id: "gufeng", label: "古风宣纸", bg: "#efe6d2", panel: "#faf4e3", text: "#4b3f2e", sub: "#8f7d5c", border: "#dfd2b8" },
  { id: "pink", label: "庭前落英", bg: "#fbefF2", panel: "#fff7f9", text: "#5a3a45", sub: "#a98a95", border: "#f0d9e0" },
  { id: "night", label: "夜墨", bg: "#14161c", panel: "#1e222b", text: "#e2ded4", sub: "#8b93a3", border: "#2c323f" },
];

export function getExtraTheme(id: string | undefined): ExtraReadingTheme {
  return EXTRA_READING_THEMES.find((theme) => theme.id === id) ?? EXTRA_READING_THEMES[0];
}

export type ExtraWork = {
  id: string;
  characterId: string;
  title: string;
  category?: string;
  tags?: string[];
  favorite?: boolean;
  /** 生成模式：正文 / HTML 作品；undefined 视为 prose */
  mode?: ExtraGenerationMode;
  /** 阅读美化主题 id */
  theme?: string;
  /** 每十节摘要 / 每百节大总结 */
  summaries?: ExtraSummary[];
  createdAt: string;
  updatedAt: string;
  config: ExtraWorkConfig;
};

export type ExtraChapter = {
  id: string;
  workId: string;
  index: number;
  /** 这一节用户写的「番外要求 / 续写要求」 */
  requirement: string;
  content: string;
  createdAt: string;
  model?: string;
};

/** 剧本：可复用的番外指令（写要求时一键套用） */
export type ExtraScript = {
  id: string;
  title: string;
  content: string;
  tags?: string[];
  createdAt: string;
  updatedAt: string;
};

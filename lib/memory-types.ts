// lib/memory-types.ts

import type { ContentAppId } from "./settings-types";

export type MemoryEntry = {
    id: string;
    characterId: string;
    sourceApp: ContentAppId;
    /** long_term = 长期事件记忆；core = 核心关系记忆；cognition = L1 认知（角色对用户的长期印象） */
    type: "long_term" | "core" | "cognition";
    content: string;
    embedding?: number[];
    importance: number;         // 0-1
    createdAt: string;
    updatedAt: string;
    sourceMessageIds?: string[];
    metadata?: Record<string, unknown>;
};

export type MemoryConfig = {
    autoSummarizeEnabled: boolean;          // whether auto-summarization runs after N events
    autoBuildCoreEnabled: boolean;          // whether core memories rebuild after long-term summarization
    vectorRecallEnabled: boolean;           // whether vector embedding recall is used for memory retrieval
    maxLongTermEntries: number;
    summarizationEventInterval: number;     // trigger summarization every N events
    coreSummarizationInterval: number;      // trigger core-memory rebuild every N new long-term memories
    shortTermTokenBudget: number;           // token limit for short-term event log
    coreMemoryTokenBudget: number;          // token limit for injected core memories
    longTermTokenBudget: number;            // token limit for injected long-term memories
    autoBuildCognitionEnabled: boolean;     // 是否自动把长期记忆沉淀为「认知」（角色对用户的长期印象）
    cognitionTokenBudget: number;           // 认知注入 prompt 的 token 预算
    cognitionSummaryInterval: number;       // 每 N 条长期记忆触发一次认知沉淀
    cognitionPrompt: string;                // 认知沉淀提示词模板（{{char}} {{memories}} {{cognitions}}）
    autoBuildTripleEnabled: boolean;        // 是否自动从长期记忆抽取实体关系三元组（知识图谱）
    tripleSummaryInterval: number;          // 每 N 条新长期记忆抽取一次三元组
    triplePrompt: string;                   // 三元组抽取提示词模板（{{char}} {{memories}} {{triples}}）
    summarizationPrompt: string;            // user-editable prompt template for memory summarization
    coreMemoryPrompt: string;               // user-editable prompt template for core-memory extraction
    vnSummaryPrompt: string;                // user-editable prompt for VN chapter summarization
    shortTermAllowedSources?: {
        chat?: boolean;
        group_chat?: boolean;
        moments?: boolean;
        checkphone?: boolean;
        diary?: boolean;
        xiaohongshu?: boolean;
        interview_magazine?: boolean;
        cocreate?: boolean;
        game?: boolean;
        story?: boolean;
        vn?: boolean;
        adventure?: boolean;
        custom_app?: boolean;
    };
};

export type MemorySearchResult = {
    entry: MemoryEntry;
    score: number;
};

/**
 * Default summarization prompt template.
 * Placeholders: {{char}}, {{earliest}}, {{latest}}, {{events}}
 */
export const DEFAULT_SUMMARIZATION_PROMPT = `你是一个记忆整理助手。根据以下事件记录，创建一段简洁的事实性总结。

角色：{{char}}
时间跨度：{{earliest}} 至 {{latest}}

事件记录：
{{events}}

要求：
- 用第三人称描述{{char}}和用户之间的互动
- 保留关键事实：提到的名字、做出的承诺、情感变化、关系里程碑
- 保留用户分享的具体信息（生日、偏好、习惯）
- 保留朋友圈等非聊天事件中的关键信息
- 100-200字
- 不要包含格式标记

总结：`;

/**
 * Default core-memory summarization prompt template.
 * Placeholders: {{char}}, {{earliest}}, {{latest}}, {{events}}
 */
export const DEFAULT_CORE_MEMORY_PROMPT = `你是一个核心记忆整理助手。请根据以下长期记忆记录，为{{char}}整理一段“核心记忆”总结。

角色：{{char}}
时间跨度：{{earliest}} 至 {{latest}}

长期记忆记录：
{{events}}

要求：
- 突出最关键、最稳定、最影响关系判断的事实
- 确认在一起 / 确认分手 / 复合
- 订婚 / 结婚 / 离婚
- 恋爱周年、结婚纪念日、在一起多久
- 明确的长期关系身份（如恋人、前任、配偶）
- 共同生活的重要里程碑（如同居、见家长、共同养宠物）
- 普通日常聊天
- 一般情绪波动
- 暂时性的矛盾或暧昧
- 普通偏好信息
- 任何不确定、推测性的内容
- 用第三人称，事实性描述
- 80-180字
- 不要使用 JSON、列表符号、标题或格式标记

核心记忆总结：`;

export const DEFAULT_COGNITION_PROMPT = `你是一个「认知沉淀」助手：帮{{char}}把长期相处中积累的长期记忆，沉淀成对用户的理解（不是事件流水账，是{{char}}自己长期观察后形成的判断）。

角色：{{char}}

已有的认知（可能为空）：
{{cognitions}}

新的长期记忆（最近经历的事）：
{{memories}}

要求：
- 用{{char}}的视角去理解用户，写成一条条简短的判断（不用写“我觉得”，直接陈述；提到用户时一律写 {{user}} 这个占位符，系统会自动替换成合适的称呼/名字，不要写「TA」或写具体名字）
- 关注：性格特点、情绪模式、累/难过时更需要什么、喜好与雷点、在意的东西、变化轨迹（例如：一开始很拘谨，熟了以后很爱撒娇）
- 写从经历里「悟」出来的东西，不写具体哪天发生了什么事
- 更新过期/不准确的旧认知，合并相近的条目
- 输出 3~8 条，每行一条，以「- 」开头，每条 12~60 字
- 不要输出任何标题、解释或其他内容

认知清单：`;

export const DEFAULT_TRIPLE_PROMPT = `你是「知识图谱」抽取助手：从下面这些长期记忆里抽出实体关系三元组（主体 | 关系 | 客体）。

角色：{{char}}

长期记忆：
{{memories}}

已有三元组（避免重复，可更新）：
{{triples}}

要求：
- 只抽明确、稳定、以后可能用得上的事实关系（人物、地点、店/物、宠物、学校/工作、生日/纪念日、爱好等）
- 每条一行，格式：主体 | 关系 | 客体
- 关系用简短词，例如：是…的朋友 / 住在 / 去了 / 喜欢 / 讨厌 / 在…工作 / 养了 / 生日是 / 属于
- 指代 user 时写「用户」；具体名字照抄原文
- 不要写推测，不要写“可能”
- 输出 0~10 条；不要标题、不要解释

三元组：`;

export const DEFAULT_MEMORY_CONFIG: MemoryConfig = {
    autoSummarizeEnabled: true,
    autoBuildCoreEnabled: true,
    vectorRecallEnabled: true,
    maxLongTermEntries: 500,
    summarizationEventInterval: 80,
    coreSummarizationInterval: 5,
    shortTermTokenBudget: 100000,
    coreMemoryTokenBudget: 100000,
    longTermTokenBudget: 100000,
    autoBuildCognitionEnabled: true,
    cognitionTokenBudget: 3000,
    cognitionSummaryInterval: 5,
    cognitionPrompt: DEFAULT_COGNITION_PROMPT,
    autoBuildTripleEnabled: true,
    tripleSummaryInterval: 5,
    triplePrompt: DEFAULT_TRIPLE_PROMPT,
    summarizationPrompt: DEFAULT_SUMMARIZATION_PROMPT,
    coreMemoryPrompt: DEFAULT_CORE_MEMORY_PROMPT,
    vnSummaryPrompt: "",
    shortTermAllowedSources: {
        chat: true,
        group_chat: true,
        moments: true,
        checkphone: true,
        diary: true,
        xiaohongshu: true,
        interview_magazine: true,
        cocreate: true,
        game: true,
        story: true,
        vn: true,
        adventure: true,
        custom_app: true,
    },
};

// lib/relationship-engine.ts
// 「关系成长档案」核心逻辑：解析并执行 [[ACTION:RELATION | ...]] 指令、
// 与婚嫁档案联动（结婚后自动升级阶段并建议称呼）。

import {
    loadRelationshipProfile,
    createEmptyRelationshipProfile,
    saveRelationshipProfile,
    dispatchRelationshipUpdated,
} from "./relationship-storage";
import type {
    RelationshipProfile,
    RelationshipStage,
    RelationshipStageId,
    RelationshipMilestone,
    RelationshipCallVariant,
} from "./relationship-types";
import type { WeddingRecord } from "./wedding-types";

export const RELATIONSHIP_STAGES: RelationshipStage[] = [
    { id: "stranger", label: "初识", hint: "刚认识，还带着客气和距离" },
    { id: "acquaintance", label: "熟络", hint: "聊得来，像朋友一样自然" },
    { id: "close", label: "亲密", hint: "关系很好，会互相惦记" },
    { id: "ambiguous", label: "暧昧", hint: "互相心动，还在试探" },
    { id: "lover", label: "恋人", hint: "已经在一起了，亲昵自然" },
    { id: "partner", label: "伴侣", hint: "稳定的伴侣关系，可能已经同居" },
    { id: "spouse", label: "已婚", hint: "已经结婚，是夫妻" },
    { id: "custom", label: "自定义", hint: "" },
];

const STAGE_ORDER: RelationshipStageId[] = [
    "stranger", "acquaintance", "close", "ambiguous", "lover", "partner", "spouse",
];

const STAGE_ALIASES: Array<{ stage: RelationshipStageId; words: string[] }> = [
    { stage: "stranger", words: ["初识", "陌生", "刚认识", "不认识", "stranger"] },
    { stage: "acquaintance", words: ["熟络", "朋友", "普通朋友", "认识", "acquaintance"] },
    { stage: "close", words: ["亲密", "关系好", "很好", "close"] },
    { stage: "ambiguous", words: ["暧昧", "心动", "试探", "ambiguous"] },
    { stage: "lover", words: ["恋人", "恋爱", "情侣", "在一起", "交往", "同居", "lover"] },
    { stage: "partner", words: ["伴侣", "稳定伴侣", "partner"] },
    { stage: "spouse", words: ["已婚", "结婚", "夫妻", "老公", "老婆", "spouse", "married"] },
];

export const RELATIONSHIP_COMMAND_GUIDE = `可用指令（回复末尾另起一行输出，系统会解析并从正文剥掉）：
[[ACTION:RELATION | 称呼 | 宝宝]]
[[ACTION:RELATION | 场合称呼 | 撒娇时 | 宝贝]]
[[ACTION:RELATION | 用户称呼 | 老公]]
[[ACTION:RELATION | 阶段 | 恋人]]（初识/熟络/亲密/暧昧/恋人/伴侣/已婚）
[[ACTION:RELATION | 里程碑 | YYYY-MM-DD | 在一起]]
[[ACTION:RELATION | 备注 | 已经结婚了，住在一起]]
说明：只在 user 明确希望你改口、或你们关系确有实质进展时更新；内容必须来自真实对话，不要编造；更新后本轮起就按新档案说话。`;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export type RelationshipCommandContext = {
    characterId: string;
    characterName?: string;
    userName?: string;
};

function newId(prefix: string): string {
    return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function formatIsoDate(date: Date): string {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, "0");
    const d = String(date.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
}

export function todayIsoRelation(now: Date = new Date()): string {
    return formatIsoDate(now);
}

export function getStageRank(stage: RelationshipStageId): number {
    const idx = STAGE_ORDER.indexOf(stage);
    return idx < 0 ? 0 : idx;
}

export function getRelationshipStageLabel(profile: RelationshipProfile | null | undefined): string {
    if (!profile) return "初识";
    if (profile.stage === "custom") return profile.stageLabel?.trim() || "自定义";
    return RELATIONSHIP_STAGES.find(stage => stage.id === profile.stage)?.label || "初识";
}

export function getRelationshipStageHint(profile: RelationshipProfile | null | undefined): string {
    if (!profile) return "";
    if (profile.stage === "custom") return "";
    return RELATIONSHIP_STAGES.find(stage => stage.id === profile.stage)?.hint || "";
}

export function resolveRelationshipStage(input: string): { stage: RelationshipStageId; label?: string } | null {
    const text = (input || "").trim().toLowerCase();
    if (!text) return null;
    for (const entry of STAGE_ALIASES) {
        if (entry.words.some(word => text === word.toLowerCase() || text.includes(word.toLowerCase()))) {
            return { stage: entry.stage };
        }
    }
    // 不是已知阶段 → 当作自定义阶段名
    return { stage: "custom", label: input.trim().slice(0, 16) };
}

export function formatRelationshipMilestones(milestones?: RelationshipMilestone[] | null): string {
    if (!milestones || milestones.length === 0) return "";
    return [...milestones]
        .sort((a, b) => (a.date || "").localeCompare(b.date || ""))
        .map(item => `${item.date ? item.date + " " : ""}${item.label}`)
        .join("；");
}

/** 认识天数：优先 since，其次档案创建时间 */
export function getRelationshipDays(profile: RelationshipProfile | null | undefined, now: Date = new Date()): number | null {
    if (!profile) return null;
    const start = profile.since && DATE_RE.test(profile.since)
        ? new Date(profile.since + "T00:00:00")
        : new Date(profile.createdAt);
    if (Number.isNaN(start.getTime())) return null;
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const startDay = new Date(start.getFullYear(), start.getMonth(), start.getDate());
    const days = Math.floor((today.getTime() - startDay.getTime()) / (24 * 60 * 60 * 1000));
    return Math.max(0, days);
}

function cloneProfile(profile: RelationshipProfile): RelationshipProfile {
    return {
        ...profile,
        milestones: (profile.milestones || []).map(item => ({ ...item })),
        callVariants: (profile.callVariants || []).map(item => ({ ...item })),
    };
}

function upsertMilestone(profile: RelationshipProfile, date: string, label: string): boolean {
    const cleanLabel = label.trim().slice(0, 60);
    if (!cleanLabel) return false;
    const exists = profile.milestones.some(item => item.label === cleanLabel && item.date === date);
    if (exists) return false;
    profile.milestones.push({ id: newId("ms"), date, label: cleanLabel });
    profile.milestones.sort((a, b) => (a.date || "").localeCompare(b.date || ""));
    return true;
}

function upsertVariant(profile: RelationshipProfile, scene: string, name: string): boolean {
    const cleanScene = scene.trim().slice(0, 20);
    const cleanName = name.trim().slice(0, 20);
    if (!cleanName) return false;
    const variants = profile.callVariants || [];
    const idx = variants.findIndex(item => item.scene === cleanScene);
    if (idx >= 0) {
        variants[idx] = { ...variants[idx], name: cleanName };
    } else {
        variants.push({ id: newId("call"), scene: cleanScene || "平时", name: cleanName });
    }
    profile.callVariants = variants.slice(0, 8);
    return true;
}

/**
 * 执行一条 RELATION 指令。body 是 `ACTION:RELATION |` 后面的部分：
 * 「动作 | 参数1 | 参数2 | ...」
 */
export async function executeRelationCommand(body: string, ctx: RelationshipCommandContext): Promise<boolean> {
    const parts = body.split(/[|｜]/).map(part => part.trim());
    const action = parts[0];
    const args = parts.slice(1);
    if (!action) return false;

    const existing = loadRelationshipProfile(ctx.characterId);
    const profile = existing ? cloneProfile(existing) : createEmptyRelationshipProfile(ctx.characterId);
    const today = todayIsoRelation();
    let changed = false;

    switch (action) {
        case "称呼": {
            const name = (args[0] || "").trim().slice(0, 20);
            if (!name) return false;
            profile.callUser = name;
            changed = true;
            break;
        }
        case "场合称呼": {
            const scene = (args[0] || "").trim();
            const name = (args[1] || "").trim();
            if (!name) return false;
            changed = upsertVariant(profile, scene, name);
            break;
        }
        case "删除场合称呼": {
            const scene = (args[0] || "").trim();
            const variants = profile.callVariants || [];
            const next = variants.filter(item => item.scene !== scene);
            if (next.length === variants.length) return false;
            profile.callVariants = next;
            changed = true;
            break;
        }
        case "用户称呼": {
            const name = (args[0] || "").trim().slice(0, 20);
            if (!name) return false;
            profile.callChar = name;
            changed = true;
            break;
        }
        case "阶段": {
            const input = args.join(" ").trim();
            if (!input) return false;
            const resolved = resolveRelationshipStage(input);
            if (!resolved) return false;
            profile.stage = resolved.stage;
            profile.stageLabel = resolved.stage === "custom" ? resolved.label : undefined;
            changed = true;
            break;
        }
        case "里程碑": {
            let date = today;
            let labelArgs = args;
            if (args[0] && DATE_RE.test(args[0])) {
                date = args[0];
                labelArgs = args.slice(1);
            }
            const label = labelArgs.join(" ").trim();
            if (!label) return false;
            changed = upsertMilestone(profile, date, label);
            break;
        }
        case "备注": {
            const note = args.join(" ").trim().slice(0, 120);
            if (!note) return false;
            profile.note = note;
            changed = true;
            break;
        }
        case "认识日期": {
            const date = (args[0] || "").trim();
            if (!DATE_RE.test(date)) return false;
            profile.since = date;
            changed = true;
            break;
        }
        default:
            return false;
    }

    if (!changed) return false;
    profile.updatedBy = "character";
    saveRelationshipProfile(profile);
    dispatchRelationshipUpdated();
    return true;
}

/**
 * 与婚嫁档案联动：领证/结婚后自动把关系阶段升到「已婚」、补里程碑；
 * 如果还没有称呼，默认给一个「老婆」（用户可随时修改）。
 * 只升不降，不覆盖用户/角色已填的内容。
 */
export function syncRelationshipFromWedding(record: WeddingRecord): boolean {
    if (record.status !== "licensed" && record.status !== "married") return false;

    const existing = loadRelationshipProfile(record.charId);
    const profile = existing ? cloneProfile(existing) : createEmptyRelationshipProfile(record.charId);
    let changed = false;

    if (getStageRank(profile.stage) < getStageRank("spouse")) {
        profile.stage = "spouse";
        profile.stageLabel = undefined;
        changed = true;
    }
    if (!profile.callUser) {
        profile.callUser = "老婆";
        changed = true;
    }
    if (!profile.note) {
        profile.note = "已经结婚了";
        changed = true;
    }
    if (!profile.since) {
        const startDate = formatIsoDate(new Date(record.createdAt || Date.now()));
        profile.since = startDate;
        changed = true;
    }

    if (record.licenseDate) {
        if (upsertMilestone(profile, record.licenseDate, "领证")) changed = true;
    }
    if (record.status === "married") {
        const ceremonyDate = record.ceremonyDate || record.weddingDate || todayIsoRelation();
        if (upsertMilestone(profile, ceremonyDate, "结婚")) changed = true;
    }

    if (!changed) return false;
    profile.updatedBy = "wedding";
    saveRelationshipProfile(profile);
    dispatchRelationshipUpdated();
    return true;
}

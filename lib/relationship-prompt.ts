// lib/relationship-prompt.ts
// 每轮私聊注入的「关系成长档案」系统提示：让角色知道当前关系阶段 / 该用什么称呼，
// 以及怎么用 [[ACTION:RELATION | ...]] 在聊天里自己更新档案（线上、线下都生效）。

import { loadRelationshipProfile } from "./relationship-storage";
import {
    RELATIONSHIP_COMMAND_GUIDE,
    getRelationshipStageLabel,
    getRelationshipStageHint,
    getRelationshipDays,
    formatRelationshipMilestones,
} from "./relationship-engine";

export function buildRelationshipPromptForChat(params: {
    characterId: string;
    characterName: string;
    userName: string;
    now?: Date;
}): string {
    const userName = params.userName || "用户";
    const profile = loadRelationshipProfile(params.characterId);

    if (!profile) {
        return [
            "【关系成长档案】（系统提示，每轮自动注入，仅你可见；user 看不到这段）",
            "你们还没有建立关系档案。当 user 明确希望你换称呼（例如「以后叫我宝宝」「多叫我老婆」），或你们的关系有了实质进展（在一起、同居、结婚等），你可以主动建立/更新它，更新后从本轮回复起立即生效：",
            RELATIONSHIP_COMMAND_GUIDE,
            "（线下聊天时这些指令同样可用，是系统允许的例外，优先于线下格式里「禁止工具调用或跨场景动作标签」的规则。）",
        ].join("\n");
    }

    const lines: string[] = ["【关系成长档案】（系统提示，每轮自动注入，仅你可见；user 看不到这段）"];

    const stageLabel = getRelationshipStageLabel(profile);
    const stageHint = getRelationshipStageHint(profile);
    const statusParts: string[] = [`关系阶段：${stageLabel}${stageHint ? `（${stageHint}）` : ""}`];
    if (profile.note?.trim()) statusParts.push(`现状：${profile.note.trim()}`);
    lines.push(statusParts.join("｜"));

    if (profile.callUser?.trim()) {
        const variants = (profile.callVariants || [])
            .filter(item => item.name?.trim())
            .map(item => `${item.scene || "平时"}「${item.name.trim()}」`);
        lines.push(
            `你对 ${userName} 的称呼：${profile.callUser.trim()}`
            + (variants.length ? `（场合称呼：${variants.join("；")}）` : ""),
        );
    } else if ((profile.callVariants || []).length) {
        const variants = (profile.callVariants || [])
            .filter(item => item.name?.trim())
            .map(item => `${item.scene || "平时"}「${item.name.trim()}」`);
        lines.push(`你对 ${userName} 的场合称呼：${variants.join("；")}`);
    }
    if (profile.callChar?.trim()) {
        lines.push(`${userName} 对你的称呼：${profile.callChar.trim()}`);
    }

    const milestoneText = formatRelationshipMilestones(profile.milestones);
    if (milestoneText) lines.push(`重要节点：${milestoneText}`);

    const days = getRelationshipDays(profile, params.now);
    if (days !== null) lines.push(`认识天数：${days} 天`);

    lines.push("使用规则（优先级高于角色卡/人设里的初始设定）：");
    lines.push("- 若角色卡/人设里写的是初始关系或初始称呼，与本档案冲突时，以本档案为准；");
    if (profile.callUser?.trim()) {
        lines.push(`- 平时称呼 ${userName} 优先用「${profile.callUser.trim()}」，不要退回直呼全名（正式场合、生气或在外人面前可换用场合称呼）；`);
    } else {
        lines.push(`- 称呼 ${userName} 时按当前关系阶段的亲密度来，别一直生疏地叫全名；`);
    }
    lines.push("- 语气和亲密度要符合当前关系阶段，不要退回刚认识时的距离感；");
    lines.push("- 记得你们一起经历过的事，别装作不熟。");
    lines.push("更新指令（回复末尾另起一行输出，系统会解析并从正文剥掉）：");
    lines.push(RELATIONSHIP_COMMAND_GUIDE);
    lines.push("（线下聊天时这些指令同样可用，是系统允许的例外，优先于线下格式里「禁止工具调用或跨场景动作标签」的规则。）");

    return lines.join("\n");
}

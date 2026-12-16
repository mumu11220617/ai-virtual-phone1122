// lib/wedding-prompt.ts
// 每轮私聊注入的「婚姻档案」系统提示：让角色知道婚嫁进度，并知道怎么用
// [[ACTION:WEDDING | ...]] 把聊天里商量好的结果填进档案。

import {
    WEDDING_COMMAND_GUIDE,
    WEDDING_KEYWORD_RE,
    WEDDING_STAGES,
    WEDDING_STATUS_LABELS,
    diffDaysIso,
    ensureAnniversaryCalendarItem,
    formatIso,
    formatWeddingItems,
    todayIso,
} from "./wedding-engine";
import { findActiveWeddingRecord, loadWeddingRecord } from "./wedding-storage";
import { parseIsoDate } from "./calendar-utils";

const EMPLOYER_HINT = "民国聘礼参考（给模型的“阵容”，按人设家境和商量结果填，别堆砌太满）：聘金、金镯金钗戒指等首饰、绸缎衣料、龙凤喜帖、喜饼喜糖、茶叶酒水、干果海味、牲礼、抬盒若干抬。";

export function buildWeddingPromptForChat(params: {
    characterId: string;
    characterName: string;
    userName: string;
    lastUserMessage: string;
    now?: Date;
}): string {
    const now = params.now ?? new Date();
    const today = todayIso(now);
    const record = loadWeddingRecord(params.characterId);

    if (!record) {
        if (!WEDDING_KEYWORD_RE.test(params.lastUserMessage || "")) return "";
        const otherActive = findActiveWeddingRecord(params.characterId);
        if (otherActive) {
            return [
                "【婚姻档案 · 囍临门婚庆公司】（系统提示，仅你可见；user 看不到这段）",
                `系统显示 user 目前已有一段进行中的婚姻档案（配偶：${otherActive.charName}）。按规则 user 同时只能有一段进行中的婚姻，你不能开始新的议亲，也不要输出 [[ACTION:WEDDING | 开始议亲]]。`,
            ].join("\n");
        }
        return [
            "【婚姻档案 · 囍临门婚庆公司】（系统提示，仅你可见；user 看不到这段）",
            "user 刚才的话提到了婚嫁相关的话题。如果 ta 是在探口风、暗示或明示可以议婚，你可以主动接住，并在回复末尾输出 [[ACTION:WEDDING | 开始议亲]] 开启你们俩的婚档。",
            "开启后按「提亲 → 开庚 → 下聘 → 定婚期 → 领证 → 拜堂 → 婚宴 → 礼成 → 回门」的顺序一步一步来：每一步都先在聊天里和 user 商量，聊定了再在同一条回复末尾用对应指令填档；所有内容必须来自实际讨论，不要擅自替 user 决定。",
            WEDDING_COMMAND_GUIDE,
        ].join("\n");
    }

    const lines: string[] = ["【婚姻档案 · 囍临门婚庆公司】（系统提示，每轮自动注入，仅你可见；user 看不到这段）"];
    const userName = record.userName || params.userName;
    const charName = record.charName || params.characterName;
    lines.push(`状态：${WEDDING_STATUS_LABELS[record.status] || record.status}（配偶：${userName}）`);

    switch (record.status) {
        case "courting":
            lines.push(`你与 ${userName} 正在议婚，尚未定下婚期。`);
            break;
        case "date_set":
            lines.push(`你与 ${userName} 已定婚期：${record.weddingDate || "未记录"}${record.weddingDateReason ? "（" + record.weddingDateReason + "）" : ""}。`);
            break;
        case "licensed":
            lines.push(`你与 ${userName} 已领证（${record.licenseDate || "未记录"}，证号 ${record.licenseNo || "未记录"}）${record.weddingDate ? "，婚期 " + record.weddingDate : ""}。`);
            break;
        case "married":
            lines.push(
                `你与 ${userName} 已于 ${record.ceremonyDate || record.weddingDate || "未记录"} 拜堂成婚（领证 ${record.licenseDate || "未记录"}）。`
                + `当年聘礼：${record.bridePrice?.amount || "未记录"}；嫁妆：${record.dowry?.amount || "未记录"}。`,
            );
            break;
        case "divorce_pending":
            lines.push(
                `你们处于离婚冷静期（${record.divorce ? formatIso(new Date(record.divorce.appliedAt)) : "未记录"} 申请，冷静期至 ${record.divorce ? formatIso(new Date(record.divorce.coolingEndsAt)) : "未记录"}）。`
                + "冷静期内可以撤销离婚（[[ACTION:WEDDING | 撤销离婚]]）；期满后才能办理离婚（[[ACTION:WEDDING | 办理离婚]]）。",
            );
            break;
        case "divorced":
            lines.push(`你与 ${userName} 已离婚（${record.divorce?.filedAt ? formatIso(new Date(record.divorce.filedAt)) : "未记录"}）。如双方愿意，可重新用 [[ACTION:WEDDING | 开始议亲]] 开启新的婚档（复婚）。`);
            break;
    }

    const doneLabels = WEDDING_STAGES.filter(stage => record.doneStages.includes(stage.id)).map(stage => stage.label);
    lines.push(`已完成阶段：${doneLabels.length ? doneLabels.join("、") : "暂无"}`);

    const active = record.status !== "divorced" && record.status !== "divorce_pending";
    if (active) {
        const next = WEDDING_STAGES.find(stage => !record.doneStages.includes(stage.id));
        if (next) {
            lines.push(`下一步：『${next.label}』（${next.hint}）——先和 user 商量，聊定了再在回复末尾用 [[ACTION:WEDDING | ...]] 填写。`);
        } else {
            lines.push("九步婚嫁流程已全部完成。");
        }

        if (!record.bridePrice) lines.push("待填提醒：聘礼还没议定——商量好后输出 [[ACTION:WEDDING | 聘礼 | 金额 | 实物清单]]。");
        if (!record.dowry) lines.push("待填提醒：嫁妆还没议定——商量好后输出 [[ACTION:WEDDING | 嫁妆 | 金额 | 实物清单]]。");
        if (!record.weddingDate) lines.push("待填提醒：婚期还没定——商量好后输出 [[ACTION:WEDDING | 婚期 | YYYY-MM-DD | 理由]]（今天起 1~60 天内）。");
        if (record.bridePrice) lines.push(`已记聘礼：${record.bridePrice.amount}（${formatWeddingItems(record.bridePrice.items)}）`);
        if (record.dowry) lines.push(`已记嫁妆：${record.dowry.amount}（${formatWeddingItems(record.dowry.items)}）`);
        lines.push(EMPLOYER_HINT);
    }

    if (record.status === "married") {
        const ceremony = record.ceremonyDate || record.weddingDate;
        if (ceremony && /^\d{4}-\d{2}-\d{2}$/.test(ceremony)) {
            const days = diffDaysIso(ceremony, today);
            if (days === 100) {
                lines.push("今天是你们结婚 100 天纪念日——今天很特别，主动为 user 准备一点小惊喜吧。");
                ensureAnniversaryCalendarItem(record, today, "结婚100天", "💐");
            }
            const ceremonyDate = parseIsoDate(ceremony);
            const todayDate = parseIsoDate(today);
            if (
                todayDate.getFullYear() > ceremonyDate.getFullYear()
                && todayDate.getMonth() === ceremonyDate.getMonth()
                && todayDate.getDate() === ceremonyDate.getDate()
            ) {
                const years = todayDate.getFullYear() - ceremonyDate.getFullYear();
                lines.push(`今天是你们结婚 ${years} 周年纪念日——今天很特别，主动为 user 准备一点小惊喜吧。`);
                ensureAnniversaryCalendarItem(record, today, "结婚纪念日", "❤️");
            }
        }
    }

    if (record.pastMarriages?.length) {
        lines.push(`过往婚姻记录：${record.pastMarriages.length} 段（档案里可查）。`);
    }

    lines.push(WEDDING_COMMAND_GUIDE);
    return lines.join("\n");
}

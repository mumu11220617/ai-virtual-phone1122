// lib/wedding-engine.ts
// 「囍临门婚庆公司」核心逻辑：解析/执行 [[ACTION:WEDDING | ...]] 指令，
// 推进 9 步婚嫁流程、生成信物与短信、写日历/永久记忆。
// 全程本地完成，不额外调 LLM。

import { upsertCalendarScheduleItem, deleteCalendarScheduleItem } from "./calendar-storage";
import { getWeekStartIso, parseIsoDate } from "./calendar-utils";
import { saveMemoryEntry } from "./memory-storage";
import {
    deleteWeddingRecord,
    dispatchWeddingUpdated,
    loadWeddingRecord,
    loadWeddingRecords,
    saveWeddingRecord,
} from "./wedding-storage";
import type {
    WeddingItem,
    WeddingRecord,
    WeddingRelic,
    WeddingStageId,
    WeddingStatus,
} from "./wedding-types";
import { syncRelationshipFromWedding } from "./relationship-engine";

export const WEDDING_APP_TITLE = "囍临门婚庆公司";
export const WEDDING_COMPANY_FROM = "囍临门婚庆公司";
export const WEDDING_BUREAU_FROM = "民政局";

export const WEDDING_KEYWORD_RE = /结婚|娶|嫁|婚|提亲|订婚|领证|成亲|聘礼|彩礼|开庚|婚事/;

export const WEDDING_STAGES: Array<{ id: WeddingStageId; label: string; hint: string }> = [
    { id: "proposal", label: "提亲", hint: "向对方正式提亲，商量好提亲词" },
    { id: "geng", label: "开庚", hint: "交换庚帖、合八字" },
    { id: "betrothal", label: "下聘", hint: "商量聘礼与嫁妆（金额 + 实物清单）" },
    { id: "date", label: "定婚期", hint: "商量吉日（今天起 1~60 天内）" },
    { id: "license", label: "领证", hint: "去民政局登记领证" },
    { id: "ceremony", label: "拜堂", hint: "拜堂成婚，写婚书" },
    { id: "banquet", label: "婚宴", hint: "办喜宴，宴请宾客" },
    { id: "consummation", label: "礼成", hint: "合卺礼成，结为夫妻" },
    { id: "return", label: "回门", hint: "婚后三朝回门" },
];

export const WEDDING_STATUS_LABELS: Record<WeddingStatus, string> = {
    courting: "议婚中",
    date_set: "已定婚期",
    licensed: "已领证",
    married: "已婚",
    divorce_pending: "离婚冷静期",
    divorced: "已离婚",
};

export const WEDDING_COMMAND_GUIDE = `可用指令（一行一条，放在回复最后，系统会解析并从正文剥掉）：
[[ACTION:WEDDING | 开始议亲]]
[[ACTION:WEDDING | 提亲 | 提亲词]]
[[ACTION:WEDDING | 开庚 | 庚帖正文]]
[[ACTION:WEDDING | 聘礼 | 金额 | 实物清单]]
[[ACTION:WEDDING | 嫁妆 | 金额 | 实物清单]]
[[ACTION:WEDDING | 婚期 | YYYY-MM-DD | 理由]]
[[ACTION:WEDDING | 领证 | 证号（可省略）]]
[[ACTION:WEDDING | 拜堂 | 婚书正文（可省略）]]
[[ACTION:WEDDING | 婚宴 | 备注]]
[[ACTION:WEDDING | 礼成 | 备注]]
[[ACTION:WEDDING | 回门 | 备注]]
[[ACTION:WEDDING | 离婚申请]]
[[ACTION:WEDDING | 撤销离婚]]
[[ACTION:WEDDING | 办理离婚]]
说明：
- 实物清单多项用「；」分隔，例如：金镯一对；喜饼二十盒；红绸十匹。
- 所有内容必须来自你和 user 在聊天里实际商量定的结果，不能擅自决定、不能提前替对方拍板。
- 每一步都要先聊、聊定了，才在回复末尾输出对应指令。`;

const DAY_MS = 24 * 60 * 60 * 1000;

function newId(prefix: string): string {
    return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function formatIso(date: Date): string {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, "0");
    const d = String(date.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
}

export function todayIso(now: Date = new Date()): string {
    return formatIso(now);
}

export function addDaysIso(iso: string, days: number): string {
    const base = parseIsoDate(iso);
    base.setDate(base.getDate() + days);
    return formatIso(base);
}

export function diffDaysIso(fromIso: string, toIso: string): number {
    const from = parseIsoDate(fromIso).getTime();
    const to = parseIsoDate(toIso).getTime();
    return Math.round((to - from) / DAY_MS);
}

export function parseWeddingItems(raw?: string): WeddingItem[] {
    if (!raw) return [];
    return raw
        .split(/[；;\n]+/)
        .map(part => part.trim())
        .filter(Boolean)
        .map(part => {
            const qtyMatch = /^(.*?)\s*[xX×*]\s*(.+)$/.exec(part) || /^(.+?)\s+(\d+\s*\S*)$/.exec(part);
            if (qtyMatch && qtyMatch[1].trim()) {
                return { name: qtyMatch[1].trim(), qty: qtyMatch[2].trim() };
            }
            return { name: part, qty: "一份" };
        });
}

export function formatWeddingItems(items?: WeddingItem[]): string {
    if (!items || items.length === 0) return "（未列明）";
    return items.map(item => (item.qty && item.qty !== "一份" ? `${item.name} ${item.qty}` : item.name)).join("、");
}

/** 把婚期夹到「今天起 1~60 天」内；非法日期回落到 7 天后。 */
export function clampWeddingDate(input: string, now: Date = new Date()): { date: string; clamped: boolean } {
    const today = todayIso(now);
    const trimmed = (input || "").trim();
    const valid = /^\d{4}-\d{2}-\d{2}$/.test(trimmed) && !Number.isNaN(parseIsoDate(trimmed).getTime());
    const fallback = addDaysIso(today, 7);
    const candidate = valid ? trimmed : fallback;
    const diff = diffDaysIso(today, candidate);
    if (diff < 1) return { date: addDaysIso(today, 1), clamped: true };
    if (diff > 60) return { date: addDaysIso(today, 60), clamped: true };
    return { date: candidate, clamped: !valid };
}

function pushSms(record: WeddingRecord, from: string, text: string): void {
    record.sms.push({
        id: newId("sms"),
        at: Date.now(),
        from,
        text,
    });
}

function markStageDone(record: WeddingRecord, stage: WeddingStageId, dateIso: string): void {
    if (!record.doneStages.includes(stage)) record.doneStages.push(stage);
    record.doneStages = WEDDING_STAGES.map(item => item.id).filter(id => record.doneStages.includes(id));
    record.stageDates = { ...(record.stageDates ?? {}), [stage]: dateIso };
}

function addRelic(record: WeddingRecord, stageId: WeddingRelic["stageId"], title: string, content: string, date: string): void {
    record.relics.push({
        id: newId("relic"),
        stageId,
        title,
        content,
        date,
    });
}

function addCalendarItem(record: WeddingRecord, dateIso: string, title: string, emoji: string): void {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateIso)) return;
    if ((record.calendarItems ?? []).some(item => item.date === dateIso && item.title === title)) return;
    const id = newId("wedding_cal");
    try {
        upsertCalendarScheduleItem("character", record.charId, getWeekStartIso(parseIsoDate(dateIso)), {
            id,
            date: dateIso,
            startTime: "10:00",
            endTime: "11:00",
            location: "",
            title,
            emoji,
            source: "manual",
        });
        record.calendarItems = [...(record.calendarItems ?? []), { id, date: dateIso, title }];
    } catch (err) {
        console.warn("[Wedding] 写入日历失败:", err);
    }
}

function clearWeddingCalendarItems(record: WeddingRecord): void {
    for (const item of record.calendarItems ?? []) {
        try {
            deleteCalendarScheduleItem(
                "character",
                record.charId,
                getWeekStartIso(parseIsoDate(item.date)),
                item.id,
            );
        } catch (err) {
            console.warn("[Wedding] 清理日历事项失败:", err);
        }
    }
    record.calendarItems = [];
}

async function writeWeddingMemory(characterId: string, content: string): Promise<void> {
    const now = new Date().toISOString();
    try {
        await saveMemoryEntry({
            id: newId("wedding_mem"),
            characterId,
            sourceApp: "chat",
            type: "long_term",
            content,
            importance: 0.85,
            createdAt: now,
            updatedAt: now,
            metadata: { wedding: true },
        });
    } catch (err) {
        console.warn("[Wedding] 写入永久记忆失败:", err);
    }
}

export function buildDefaultCertificate(charName: string, userName: string, weddingDate: string): string {
    return `两姓联姻，一堂缔约，良缘永结，匹配同称。看此日桃花灼灼，宜室宜家；卜他年瓜瓞绵绵，尔昌尔炽。谨以白头之约，书向鸿笺，好将红叶之盟，载明鸳谱。新郎：${charName} 新娘：${userName} 婚期：${weddingDate} 证婚：囍临门婚庆公司`;
}

export function buildDefaultGengText(charName: string, userName: string): string {
    return `庚帖：${charName} 与 ${userName} 年庚相配，八字相合，天作之合，宜室宜家。`;
}

export function buildMarriageLicenseNo(now: Date = new Date()): string {
    const year = now.getFullYear();
    const seq = String(Math.floor(1000 + Math.random() * 9000)).padStart(4, "0");
    return `结字〔${year}〕第${seq}号`;
}

export function buildLicenseSmsText(userName: string, charName: string, licenseDate: string, licenseNo: string): string {
    return `【民政局】${userName}，您与${charName}已于 ${licenseDate} 登记结婚，结婚证字号 ${licenseNo}。谨祝百年好合，永结同心。`;
}

export function buildDivorceDocText(userName: string, charName: string, date: string): string {
    return `离婚书\n立书人：${charName}、${userName}\n情缘已尽，双方自愿解除婚姻关系，自此男婚女嫁，各不相干。\n日期：${date}\n见证：囍临门婚庆公司`;
}

function sortedRelics(record: WeddingRecord): WeddingRelic[] {
    return [...record.relics].sort((a, b) => a.date.localeCompare(b.date));
}

export type WeddingCommandContext = {
    characterId: string;
    characterName: string;
    userName: string;
};

function isBlockedActive(record: WeddingRecord | null): boolean {
    return !!record && record.status !== "divorced";
}

function getOrCreateRecord(ctx: WeddingCommandContext): WeddingRecord | null {
    const existing = loadWeddingRecord(ctx.characterId);
    if (!existing) return null;
    existing.charName = ctx.characterName || existing.charName;
    if (ctx.userName) existing.userName = ctx.userName;
    return existing;
}

/**
 * 执行一条 WEDDING 指令。body 是 `ACTION:WEDDING |` 后面的部分：
 * 「动作 | 参数1 | 参数2 | 参数3」
 */
export async function executeWeddingCommand(
    body: string,
    ctx: WeddingCommandContext,
    options?: { forceDivorce?: boolean },
): Promise<boolean> {
    const parts = body.split(/[|｜]/).map(part => part.trim());
    const action = parts[0];
    const args = parts.slice(1);
    if (!action) return false;

    const today = todayIso();

    if (action === "开始议亲") {
        const existing = loadWeddingRecord(ctx.characterId);
        if (isBlockedActive(existing)) return false;

        const now = Date.now();
        const past = [...(existing?.pastMarriages ?? [])];
        if (existing && existing.status === "divorced") {
            past.push({
                marriedAt: existing.ceremonyDate || existing.weddingDate,
                licenseNo: existing.licenseNo,
                certificateText: existing.certificateText,
                divorceDate: existing.divorce?.filedAt ? formatIso(new Date(existing.divorce.filedAt)) : undefined,
                sms: existing.sms,
                relics: sortedRelics(existing),
            });
        }
        const record: WeddingRecord = {
            id: newId("wedding"),
            charId: ctx.characterId,
            era: "republic",
            charName: ctx.characterName,
            userName: ctx.userName,
            status: "courting",
            createdAt: now,
            updatedAt: now,
            doneStages: [],
            relics: [],
            sms: [],
            pastMarriages: past.length ? past : undefined,
            userPhone: existing?.userPhone,
        };
        pushSms(record, WEDDING_COMPANY_FROM, `${record.userName} 与 ${record.charName} 的婚事已登记在册，议亲开始。愿良缘永结，百年好合。`);
        saveWeddingRecord(record);
        return true;
    }

    const record = getOrCreateRecord(ctx);
    if (!record) return false;

    if (record.status === "divorce_pending" && !["撤销离婚", "办理离婚"].includes(action)) {
        return false;
    }
    if (record.status === "divorced" && action !== "开始议亲") {
        return false;
    }

    switch (action) {
        case "提亲": {
            const words = args[0] || "愿缔良缘，永结同心。";
            record.proposalDate = today;
            record.proposalWords = words;
            markStageDone(record, "proposal", today);
            addRelic(record, "proposal", "提亲帖", `${record.charName} 向 ${record.userName} 提亲：${words}`, today);
            pushSms(record, WEDDING_COMPANY_FROM, `${record.charName} 已向 ${record.userName} 正式提亲：${words}`);
            break;
        }
        case "开庚": {
            const text = args[0] || buildDefaultGengText(record.charName, record.userName);
            record.gengText = text;
            markStageDone(record, "geng", today);
            addRelic(record, "geng", "庚帖", text, today);
            pushSms(record, WEDDING_COMPANY_FROM, `${record.charName} 与 ${record.userName} 已换庚帖、合八字，天作之合。`);
            break;
        }
        case "聘礼":
        case "嫁妆": {
            const amount = args[0] || "";
            const items = parseWeddingItems(args[1]);
            if (action === "聘礼") {
                record.bridePrice = { amount: amount || "未定", items };
                pushSms(record, WEDDING_COMPANY_FROM, `聘礼已记录：${amount || "未定"}${items.length ? "，" + formatWeddingItems(items) : ""}。`);
            } else {
                record.dowry = { amount: amount || "未定", items };
                pushSms(record, WEDDING_COMPANY_FROM, `嫁妆已记录：${amount || "未定"}${items.length ? "，" + formatWeddingItems(items) : ""}。`);
            }
            if (record.bridePrice && record.dowry && !record.doneStages.includes("betrothal")) {
                markStageDone(record, "betrothal", today);
                addRelic(
                    record,
                    "betrothal",
                    "聘礼单",
                    `聘礼：${record.bridePrice.amount}（${formatWeddingItems(record.bridePrice.items)}）\n嫁妆：${record.dowry.amount}（${formatWeddingItems(record.dowry.items)}）`,
                    today,
                );
                pushSms(record, WEDDING_COMPANY_FROM, `聘礼与嫁妆已议定：聘礼 ${record.bridePrice.amount}，嫁妆 ${record.dowry.amount}。聘礼单已立。`);
            }
            break;
        }
        case "婚期": {
            const { date, clamped } = clampWeddingDate(args[0] || "");
            const reason = args[1] || "";
            record.weddingDate = date;
            if (reason) record.weddingDateReason = reason;
            if (record.status === "courting") record.status = "date_set";
            markStageDone(record, "date", today);
            addRelic(
                record,
                "date",
                "喜帖",
                `谨定于 ${date} 为 ${record.charName} 与 ${record.userName} 举行婚礼${reason ? "（" + reason + "）" : ""}。敬请光临。`,
                today,
            );
            pushSms(
                record,
                WEDDING_COMPANY_FROM,
                `婚期已定：${date}${reason ? "（" + reason + "）" : ""}。${clamped ? "（日期已按 1~60 天规则调整）" : ""}`,
            );
            addCalendarItem(record, date, `婚期 · ${record.charName}`, "💍");
            break;
        }
        case "领证": {
            const licenseNo = args[0] || buildMarriageLicenseNo();
            const licenseDate = today;
            record.licenseNo = licenseNo;
            record.licenseDate = licenseDate;
            if (record.status !== "married") record.status = "licensed";
            markStageDone(record, "license", today);
            addRelic(record, "license", "结婚证", `结婚证字号 ${licenseNo}\n${record.userName} 与 ${record.charName} 于 ${licenseDate} 登记结婚。`, today);
            pushSms(
                record,
                WEDDING_BUREAU_FROM,
                `${record.userName}，您与${record.charName}已于 ${licenseDate} 登记结婚，结婚证字号 ${licenseNo}。谨祝百年好合，永结同心。`,
            );
            await writeWeddingMemory(
                record.charId,
                `【婚姻】${licenseDate}，${record.charName} 与 ${record.userName} 在民政局登记结婚，结婚证字号 ${licenseNo}。`,
            );
            break;
        }
        case "拜堂": {
            const ceremonyDate = today;
            const cert = args[0] || buildDefaultCertificate(record.charName, record.userName, record.weddingDate || ceremonyDate);
            record.ceremonyDate = ceremonyDate;
            record.certificateText = cert;
            record.status = "married";
            markStageDone(record, "ceremony", ceremonyDate);
            addRelic(record, "ceremony", "婚书", cert, ceremonyDate);
            pushSms(record, WEDDING_COMPANY_FROM, `${record.charName} 与 ${record.userName} 已于 ${ceremonyDate} 拜堂成婚，婚书已立。`);
            addCalendarItem(record, ceremonyDate, "结婚纪念日", "❤️");
            addCalendarItem(record, addDaysIso(ceremonyDate, 100), "结婚100天", "💐");
            await writeWeddingMemory(
                record.charId,
                `【婚姻】${ceremonyDate}，${record.charName} 与 ${record.userName} 拜堂成婚（领证日期 ${record.licenseDate || "未记录"}，婚期 ${record.weddingDate || "未记录"}）。`,
            );
            break;
        }
        case "婚宴": {
            const note = args[0] || "";
            markStageDone(record, "banquet", today);
            addRelic(record, "banquet", "喜宴帖", `${record.charName} 与 ${record.userName} 于 ${today} 设喜宴款待宾客。${note ? "\n备注：" + note : ""}`, today);
            pushSms(record, WEDDING_COMPANY_FROM, `喜宴已办，宾客满堂。${note || ""}`);
            break;
        }
        case "礼成": {
            const note = args[0] || "";
            record.consummationDate = today;
            markStageDone(record, "consummation", today);
            addRelic(record, "consummation", "礼成记", `${today}，${record.charName} 与 ${record.userName} 合卺礼成，结为夫妻。${note ? "\n备注：" + note : ""}`, today);
            pushSms(record, WEDDING_COMPANY_FROM, `礼成：${record.charName} 与 ${record.userName} 合卺礼成，百年好合。`);
            break;
        }
        case "回门": {
            const note = args[0] || "";
            record.returnDate = today;
            markStageDone(record, "return", today);
            addRelic(record, "return", "回门帖", `${today}，${record.charName} 与 ${record.userName} 新婚三朝回门。${note ? "\n备注：" + note : ""}`, today);
            pushSms(record, WEDDING_COMPANY_FROM, `回门礼成：${record.charName} 与 ${record.userName} 已回门。`);
            break;
        }
        case "离婚申请": {
            if (record.status === "divorce_pending" || record.status === "divorced") return false;
            const now = Date.now();
            record.divorce = {
                appliedAt: now,
                coolingEndsAt: now + 30 * DAY_MS,
                prevStatus: record.status,
            };
            record.status = "divorce_pending";
            pushSms(
                record,
                WEDDING_COMPANY_FROM,
                `${record.userName} 与 ${record.charName} 的离婚申请已受理，30 天冷静期至 ${formatIso(new Date(record.divorce.coolingEndsAt))}，期间可撤销。`,
            );
            break;
        }
        case "撤销离婚": {
            if (record.status !== "divorce_pending" || !record.divorce) return false;
            record.status = record.divorce.prevStatus || "married";
            record.divorce = undefined;
            pushSms(record, WEDDING_COMPANY_FROM, `离婚申请已撤销，${record.userName} 与 ${record.charName} 的婚姻继续有效。`);
            break;
        }
        case "办理离婚": {
            if (record.status !== "divorce_pending" || !record.divorce) return false;
            if (!options?.forceDivorce && Date.now() < record.divorce.coolingEndsAt) return false;
            const filedAt = Date.now();
            const date = formatIso(new Date(filedAt));
            record.status = "divorced";
            record.divorce.filedAt = filedAt;
            record.divorce.docText = buildDivorceDocText(record.userName, record.charName, date);
            addRelic(record, "divorce", "离婚书", record.divorce.docText, date);
            pushSms(record, WEDDING_COMPANY_FROM, `${record.userName} 与 ${record.charName} 已于 ${date} 办理离婚，婚姻关系解除。`);
            clearWeddingCalendarItems(record);
            await writeWeddingMemory(
                record.charId,
                `【婚姻】${date}，${record.charName} 与 ${record.userName} 办理离婚，婚姻关系解除。`,
            );
            break;
        }
        default:
            return false;
    }

    saveWeddingRecord(record);
    // 与关系成长档案联动：领证/结婚后自动升级阶段并补里程碑（不覆盖已填的称呼）
    try {
        syncRelationshipFromWedding(record);
    } catch (err) {
        console.warn("[Wedding] 关系档案联动失败:", err);
    }
    return true;
}

/** 作废本次婚档（测试重来）：清掉日历事项 + 删除档案 */
export function dropWeddingRecord(characterId: string): void {
    const record = loadWeddingRecord(characterId);
    if (!record) return;
    clearWeddingCalendarItems(record);
    deleteWeddingRecord(characterId);
    dispatchWeddingUpdated();
}

/** 周年/百天：确保当天有日历条目（幂等） */
export function ensureAnniversaryCalendarItem(record: WeddingRecord, dateIso: string, title: string, emoji: string): void {
    if (!(record.calendarItems ?? []).some(item => item.date === dateIso && item.title === title)) {
        addCalendarItem(record, dateIso, title, emoji);
        saveWeddingRecord(record, { silent: true });
    }
}

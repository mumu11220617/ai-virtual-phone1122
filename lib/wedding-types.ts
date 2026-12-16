// lib/wedding-types.ts
// 「囍临门婚庆公司」婚姻档案数据结构（按角色存一条）。

export type WeddingStatus =
    | "courting"          // 议婚中
    | "date_set"          // 已定婚期
    | "licensed"          // 已领证
    | "married"           // 已婚
    | "divorce_pending"   // 离婚冷静期
    | "divorced";         // 已离婚

export type WeddingStageId =
    | "proposal"          // 提亲
    | "geng"              // 开庚（换庚帖、合八字）
    | "betrothal"         // 下聘（聘礼 + 嫁妆）
    | "date"              // 定婚期
    | "license"           // 领证
    | "ceremony"          // 拜堂
    | "banquet"           // 婚宴
    | "consummation"      // 礼成
    | "return";           // 回门

export interface WeddingItem {
    name: string;
    qty: string;
    note?: string;
}

export interface WeddingRelic {
    id: string;
    stageId: WeddingStageId | "divorce";
    title: string;
    content: string;
    date: string;
}

export interface WeddingSms {
    id: string;
    at: number;
    from: string;
    text: string;
}

export interface WeddingPastMarriage {
    marriedAt?: string;
    licenseNo?: string;
    certificateText?: string;
    divorceDate?: string;
    sms: WeddingSms[];
    relics: WeddingRelic[];
}

export interface WeddingRecord {
    id: string;
    charId: string;
    era: "republic";
    charName: string;
    userName: string;
    status: WeddingStatus;
    createdAt: number;
    updatedAt: number;
    doneStages: WeddingStageId[];
    proposalDate?: string;
    proposalWords?: string;
    gengText?: string;
    /** 角色方：彩礼 / 聘礼 */
    bridePrice?: { amount: string; items: WeddingItem[] };
    /** user 方：嫁妆 */
    dowry?: { amount: string; items: WeddingItem[] };
    weddingDate?: string;
    weddingDateReason?: string;
    licenseNo?: string;
    licenseDate?: string;
    certificateText?: string;
    ceremonyDate?: string;
    consummationDate?: string;
    returnDate?: string;
    relics: WeddingRelic[];
    sms: WeddingSms[];
    divorce?: {
        appliedAt: number;
        coolingEndsAt: number;
        filedAt?: number;
        docText?: string;
        prevStatus?: WeddingStatus;
    };
    pastMarriages?: WeddingPastMarriage[];
    stageDates?: Partial<Record<WeddingStageId, string>>;
    /** 领证短信要用的手机号 */
    userPhone?: string;
    /** 写入日历的事项（离婚时用来清理） */
    calendarItems?: Array<{ id: string; date: string; title?: string }>;
}

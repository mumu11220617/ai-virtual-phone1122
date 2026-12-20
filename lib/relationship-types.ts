// lib/relationship-types.ts
// 「关系成长档案」：按角色存一条，记录关系阶段 / 称呼 / 里程碑。
// 角色可以在聊天里用 [[ACTION:RELATION | ...]] 更新，用户也能在角色档案里手动改。

export type RelationshipStageId =
    | "stranger"      // 初识
    | "acquaintance"  // 熟络
    | "close"         // 亲密
    | "ambiguous"     // 暧昧
    | "lover"         // 恋人
    | "partner"       // 伴侣
    | "spouse"        // 已婚
    | "custom";       // 自定义

export type RelationshipStage = {
    id: RelationshipStageId;
    label: string;
    hint: string;
};

/** 场合称呼：例如「撒娇时」→「宝贝」 */
export type RelationshipCallVariant = {
    id: string;
    scene: string;
    name: string;
};

export type RelationshipMilestone = {
    id: string;
    /** YYYY-MM-DD */
    date: string;
    label: string;
};

/** 相处中记下的关于用户的一条「了解」：喜好 / 习惯 / 小心愿 / 说过的话 … */
export type RelationshipInsight = {
    id: string;
    /** 类别：喜欢 / 讨厌 / 习惯 / 性格 / 心愿 / 说过的话 / 重要 / 其他 */
    kind: string;
    content: string;
    /** 记下的日期（YYYY-MM-DD） */
    date: string;
    createdAt: number;
    /** 置顶（始终注入提示词） */
    pinned?: boolean;
};

export type RelationshipProfile = {
    charId: string;
    stage: RelationshipStageId;
    /** stage === "custom" 时的自定义阶段名 */
    stageLabel?: string;
    /** 角色对用户的称呼（主称呼，例如「老婆」） */
    callUser?: string;
    /** 场合称呼（撒娇时 / 生气时 / 外人面前 …） */
    callVariants?: RelationshipCallVariant[];
    /** 用户对角色称呼（例如「老公」） */
    callChar?: string;
    /** 关系现状备注（一句话，例如「已经结婚了，住在一起」） */
    note?: string;
    milestones: RelationshipMilestone[];
    /** 相处中慢慢记下的关于用户的了解（喜好 / 习惯 / 心愿 / 说过的话 …） */
    insights?: RelationshipInsight[];
    /** 开始相处的日期（YYYY-MM-DD），用来算认识天数 */
    since?: string;
    /** 最近一次是谁更新的 */
    updatedBy?: "character" | "user" | "wedding";
    createdAt: number;
    updatedAt: number;
};

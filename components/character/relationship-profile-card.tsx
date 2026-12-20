"use client";

// 角色档案里的「关系成长档案」卡片：
// 展示当前关系阶段 / 称呼 / 里程碑；用户也能手动编辑（角色在聊天里也会自动更新它）。

import { useEffect, useState } from "react";
import type { CSSProperties } from "react";
import {
    createEmptyRelationshipProfile,
    deleteRelationshipProfile,
    loadRelationshipProfile,
    saveRelationshipProfile,
    RELATIONSHIP_UPDATED_EVENT,
} from "@/lib/relationship-storage";
import {
    RELATIONSHIP_STAGES,
    RELATIONSHIP_INSIGHT_KINDS,
    getRelationshipStageLabel,
    getRelationshipStageHint,
    getRelationshipDays,
    formatRelationshipMilestones,
} from "@/lib/relationship-engine";
import type { RelationshipProfile, RelationshipStageId } from "@/lib/relationship-types";

function rid(prefix: string): string {
    return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

const inputStyle: CSSProperties = {
    width: "100%",
    background: "color-mix(in srgb, var(--c-input) 50%, transparent)",
    border: "1px dashed #666",
    padding: "6px 8px",
    fontSize: "calc(12px*var(--app-text-scale,1))",
    lineHeight: 1.4,
    fontFamily: "inherit",
    borderRadius: 6,
    color: "inherit",
};

const smallInputStyle: CSSProperties = {
    ...inputStyle,
    padding: "4px 6px",
    fontSize: "calc(11px*var(--app-text-scale,1))",
};

export function RelationshipProfileCard({ characterId }: { characterId: string }) {
    const [profile, setProfile] = useState<RelationshipProfile | null>(() => loadRelationshipProfile(characterId));
    const [editing, setEditing] = useState(false);
    const [draft, setDraft] = useState<RelationshipProfile | null>(null);

    useEffect(() => {
        const reload = () => setProfile(loadRelationshipProfile(characterId));
        reload();
        window.addEventListener(RELATIONSHIP_UPDATED_EVENT, reload);
        return () => window.removeEventListener(RELATIONSHIP_UPDATED_EVENT, reload);
    }, [characterId]);

    const startEdit = () => {
        const base: RelationshipProfile = profile
            ? {
                ...profile,
                milestones: (profile.milestones || []).map(item => ({ ...item })),
                callVariants: (profile.callVariants || []).map(item => ({ ...item })),
                insights: (profile.insights || []).map(item => ({ ...item })),
            }
            : createEmptyRelationshipProfile(characterId);
        setDraft(base);
        setEditing(true);
    };

    const cancelEdit = () => {
        setDraft(null);
        setEditing(false);
    };

    const saveDraft = () => {
        if (!draft) return;
        const saved = saveRelationshipProfile({
            ...draft,
            milestones: (draft.milestones || []).filter(item => item.label.trim()),
            callVariants: (draft.callVariants || []).filter(item => item.name.trim()),
            insights: (draft.insights || []).filter(item => item.content.trim()),
            updatedBy: "user",
        });
        setProfile(saved);
        setDraft(null);
        setEditing(false);
    };

    const removeProfile = () => {
        deleteRelationshipProfile(characterId);
        setProfile(null);
        setDraft(null);
        setEditing(false);
    };

    const patchDraft = (patch: Partial<RelationshipProfile>) => {
        setDraft(prev => (prev ? { ...prev, ...patch } : prev));
    };

    const addMilestone = () => {
        if (!draft) return;
        patchDraft({ milestones: [...draft.milestones, { id: rid("ms"), date: "", label: "" }] });
    };

    const patchMilestone = (id: string, patch: Partial<{ date: string; label: string }>) => {
        if (!draft) return;
        patchDraft({
            milestones: draft.milestones.map(item => (item.id === id ? { ...item, ...patch } : item)),
        });
    };

    const removeMilestone = (id: string) => {
        if (!draft) return;
        patchDraft({ milestones: draft.milestones.filter(item => item.id !== id) });
    };

    const addVariant = () => {
        if (!draft) return;
        patchDraft({ callVariants: [...(draft.callVariants || []), { id: rid("call"), scene: "", name: "" }] });
    };

    const patchVariant = (id: string, patch: Partial<{ scene: string; name: string }>) => {
        if (!draft) return;
        patchDraft({
            callVariants: (draft.callVariants || []).map(item => (item.id === id ? { ...item, ...patch } : item)),
        });
    };

    const removeVariant = (id: string) => {
        if (!draft) return;
        patchDraft({ callVariants: (draft.callVariants || []).filter(item => item.id !== id) });
    };

    const addInsight = () => {
        if (!draft) return;
        const today = new Date();
        const date = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
        patchDraft({
            insights: [...(draft.insights || []), { id: rid("ins"), kind: "喜欢", content: "", date, createdAt: Date.now() }],
        });
    };

    const patchInsight = (id: string, patch: Partial<{ kind: string; content: string }>) => {
        if (!draft) return;
        patchDraft({
            insights: (draft.insights || []).map(item => (item.id === id ? { ...item, ...patch } : item)),
        });
    };

    const removeInsight = (id: string) => {
        if (!draft) return;
        patchDraft({ insights: (draft.insights || []).filter(item => item.id !== id) });
    };

    if (editing && draft) {
        const stages = RELATIONSHIP_STAGES.filter(stage => stage.id !== "custom");
        return (
            <div className="ts-12 flex flex-col gap-2">
                <div>
                    <div className="ts-10 opacity-60 mb-1">关系阶段</div>
                    <select
                        value={draft.stage}
                        onChange={e => patchDraft({ stage: e.target.value as RelationshipStageId })}
                        style={inputStyle}
                    >
                        {stages.map(stage => (
                            <option key={stage.id} value={stage.id}>{stage.label}</option>
                        ))}
                        <option value="custom">自定义…</option>
                    </select>
                    {draft.stage === "custom" && (
                        <input
                            value={draft.stageLabel || ""}
                            onChange={e => patchDraft({ stageLabel: e.target.value })}
                            placeholder="自定义阶段名，例如「订婚」"
                            style={{ ...smallInputStyle, marginTop: 4 }}
                        />
                    )}
                </div>

                <div>
                    <div className="ts-10 opacity-60 mb-1">TA 怎么叫你（主称呼）</div>
                    <input
                        value={draft.callUser || ""}
                        onChange={e => patchDraft({ callUser: e.target.value })}
                        placeholder="例如：宝宝 / 老婆"
                        style={inputStyle}
                    />
                </div>

                <div>
                    <div className="ts-10 opacity-60 mb-1">场合称呼（可选）</div>
                    <div className="flex flex-col gap-1">
                        {(draft.callVariants || []).map(item => (
                            <div key={item.id} className="flex gap-1 items-center">
                                <input
                                    value={item.scene}
                                    onChange={e => patchVariant(item.id, { scene: e.target.value })}
                                    placeholder="场合，如 撒娇时"
                                    style={{ ...smallInputStyle, flex: 1 }}
                                />
                                <input
                                    value={item.name}
                                    onChange={e => patchVariant(item.id, { name: e.target.value })}
                                    placeholder="称呼，如 宝贝"
                                    style={{ ...smallInputStyle, flex: 1 }}
                                />
                                <button className="char-archive-btn" onClick={() => removeVariant(item.id)}>✕</button>
                            </div>
                        ))}
                    </div>
                    <button className="char-archive-btn mt-1" onClick={addVariant}>+ 添加场合称呼</button>
                </div>

                <div>
                    <div className="ts-10 opacity-60 mb-1">你怎么叫 TA（可选）</div>
                    <input
                        value={draft.callChar || ""}
                        onChange={e => patchDraft({ callChar: e.target.value })}
                        placeholder="例如：老公"
                        style={inputStyle}
                    />
                </div>

                <div>
                    <div className="ts-10 opacity-60 mb-1">关系现状备注</div>
                    <input
                        value={draft.note || ""}
                        onChange={e => patchDraft({ note: e.target.value })}
                        placeholder="一句话，例如：已经结婚了，住在一起"
                        style={inputStyle}
                    />
                </div>

                <div>
                    <div className="ts-10 opacity-60 mb-1">重要节点（里程碑）</div>
                    <div className="flex flex-col gap-1">
                        {(draft.milestones || []).map(item => (
                            <div key={item.id} className="flex gap-1 items-center">
                                <input
                                    type="date"
                                    value={item.date}
                                    onChange={e => patchMilestone(item.id, { date: e.target.value })}
                                    style={{ ...smallInputStyle, width: 132, flex: "none" }}
                                />
                                <input
                                    value={item.label}
                                    onChange={e => patchMilestone(item.id, { label: e.target.value })}
                                    placeholder="在一起 / 领证 / 婚礼…"
                                    style={{ ...smallInputStyle, flex: 1 }}
                                />
                                <button className="char-archive-btn" onClick={() => removeMilestone(item.id)}>✕</button>
                            </div>
                        ))}
                    </div>
                    <button className="char-archive-btn mt-1" onClick={addMilestone}>+ 添加节点</button>
                </div>

                <div>
                    <div className="ts-10 opacity-60 mb-1">开始相处日期（算认识天数，可选）</div>
                    <input
                        type="date"
                        value={draft.since || ""}
                        onChange={e => patchDraft({ since: e.target.value })}
                        style={{ ...smallInputStyle, width: 160 }}
                    />
                </div>

                <div>
                    <div className="ts-10 opacity-60 mb-1">TA 记住的关于你的事（相处中慢慢了解到的）</div>
                    <div className="flex flex-col gap-1">
                        {(draft.insights || []).map(item => (
                            <div key={item.id} className="flex gap-1 items-center">
                                <select
                                    value={item.kind}
                                    onChange={e => patchInsight(item.id, { kind: e.target.value })}
                                    style={{ ...smallInputStyle, width: 92, flex: "none" }}
                                >
                                    {RELATIONSHIP_INSIGHT_KINDS.map(kind => (
                                        <option key={kind} value={kind}>{kind}</option>
                                    ))}
                                </select>
                                <input
                                    value={item.content}
                                    onChange={e => patchInsight(item.id, { content: e.target.value })}
                                    placeholder="写一条 TA 记住的事…"
                                    style={{ ...smallInputStyle, flex: 1 }}
                                />
                                <button className="char-archive-btn" onClick={() => removeInsight(item.id)}>✕</button>
                            </div>
                        ))}
                    </div>
                    <button className="char-archive-btn mt-1" onClick={addInsight}>+ 添加一条</button>
                </div>

                <div className="flex gap-2 mt-1">
                    <button className="char-archive-btn" onClick={saveDraft}>保存</button>
                    <button className="char-archive-btn" onClick={cancelEdit}>取消</button>
                    {profile && (
                        <button className="char-archive-btn char-archive-btn-danger ml-auto" onClick={removeProfile}>
                            删除档案
                        </button>
                    )}
                </div>
            </div>
        );
    }

    if (!profile) {
        return (
            <div className="ts-12 flex flex-col gap-2">
                <p className="ts-10 opacity-60">
                    还没建立关系档案。聊天里让 TA 改口（例如「以后叫我宝宝」「多叫我老婆」），TA 会自己记下来；
                    也可以手动建立。
                </p>
                <div>
                    <button className="char-archive-btn" onClick={startEdit}>建立档案</button>
                </div>
            </div>
        );
    }

    const stageLabel = getRelationshipStageLabel(profile);
    const stageHint = getRelationshipStageHint(profile);
    const days = getRelationshipDays(profile);
    const milestoneText = formatRelationshipMilestones(profile.milestones);
    const variants = (profile.callVariants || []).filter(item => item.name?.trim());

    return (
        <div className="ts-12 flex flex-col gap-1">
            <div className="flex items-center justify-between gap-2 flex-wrap">
                <div>
                    <span className="ts-10 opacity-60">关系阶段</span>
                    <span style={{ marginLeft: 6, fontWeight: 600 }}>{stageLabel}</span>
                    {stageHint ? <span className="ts-10 opacity-60">（{stageHint}）</span> : null}
                    {days !== null ? <span className="ts-10 opacity-60"> · 认识 {days} 天</span> : null}
                </div>
                <button className="char-archive-btn" onClick={startEdit}>编辑</button>
            </div>
            {profile.note ? <div>现状：{profile.note}</div> : null}
            {profile.callUser ? (
                <div>
                    TA 怎么叫你：<b>{profile.callUser}</b>
                    {variants.length > 0 ? (
                        <span className="ts-10 opacity-70">
                            （{variants.map(item => `${item.scene || "平时"}「${item.name}」`).join("；")}）
                        </span>
                    ) : null}
                </div>
            ) : null}
            {profile.callChar ? <div>你怎么叫 TA：<b>{profile.callChar}</b></div> : null}
            {milestoneText ? <div className="ts-10 opacity-80">重要节点：{milestoneText}</div> : null}
            {(profile.insights || []).length > 0 ? (
                <div>
                    <div className="ts-10 opacity-60">TA 记住的关于你的事</div>
                    <div className="flex flex-col gap-0.5">
                        {(profile.insights || []).map(item => (
                            <div key={item.id} className="ts-10">
                                <span style={{ opacity: 0.6 }}>[{item.kind}]</span> {item.content}
                                {item.date ? <span style={{ opacity: 0.45 }}>（{item.date}）</span> : null}
                            </div>
                        ))}
                    </div>
                </div>
            ) : null}
            <div className="ts-10 opacity-50">角色在聊天里也会自动更新这份档案（线上、线下都可以）。</div>
        </div>
    );
}

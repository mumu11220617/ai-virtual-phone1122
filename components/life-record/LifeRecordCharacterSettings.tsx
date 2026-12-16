"use client";

import React, { useState } from "react";
import { loadCharacters, saveCharacters } from "@/lib/character-storage";
import type { LifeRecordModule } from "@/lib/life-record/types";

const MODULES: Array<{ key: string; flag: string; label: string }> = [
    { key: "todo", flag: "lifeRecordTodoEnabled", label: "待办" },
    { key: "diet", flag: "lifeRecordDietEnabled", label: "饮食" },
    { key: "exercise", flag: "lifeRecordExerciseEnabled", label: "锻炼" },
    { key: "water", flag: "lifeRecordWaterEnabled", label: "饮水" },
    { key: "sleep", flag: "lifeRecordSleepEnabled", label: "睡眠" },
    { key: "period", flag: "lifeRecordPeriodEnabled", label: "生理期" },
    { key: "med", flag: "lifeRecordMedEnabled", label: "药盒" },
    { key: "expense", flag: "lifeRecordExpenseEnabled", label: "记账" },
    { key: "custom", flag: "lifeRecordCustomEnabled", label: "自定义" },
];

export function LifeRecordCharacterSettings({ characterId }: { characterId: string }) {
    const [char, setChar] = useState<Record<string, any> | null>(() =>
        (loadCharacters().find(item => item.id === characterId) as any) || null,
    );
    if (!char) return null;

    const update = (patch: Record<string, any>) => {
        const all = loadCharacters().map(item => item.id === characterId ? { ...item, ...patch } : item);
        saveCharacters(all);
        setChar(prev => prev ? { ...prev, ...patch } : prev);
    };

    const enabled = char.lifeRecordEnabled === true;

    return (
        <div style={{ fontSize: "calc(11.5px * var(--app-text-scale, 1))", lineHeight: 1.6 }}>
            <label style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 600, cursor: "pointer" }}>
                <input
                    type="checkbox"
                    checked={enabled}
                    onChange={e => update({ lifeRecordEnabled: e.target.checked })}
                />
                <span>允许 TA 查看生活记录摘要并代记（饮食/饮水/睡眠/生理期/用药/记账/锻炼）</span>
            </label>
            {enabled && (
                <div style={{ marginTop: 8, display: "flex", flexWrap: "wrap", gap: "6px 12px" }}>
                    {MODULES.map(mod => {
                        const checked = char[mod.flag] !== false;
                        return (
                            <label key={mod.key} style={{ display: "inline-flex", alignItems: "center", gap: 5, cursor: "pointer" }}>
                                <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={e => update({ [mod.flag]: e.target.checked })}
                                />
                                <span>{mod.label}</span>
                            </label>
                        );
                    })}
                </div>
            )}
            <p style={{ marginTop: 6, opacity: 0.6 }}>
                开启后，私聊每轮会把今日摘要注入提示词，TA 也能在回复里用 [[LIFE:…]] 指令帮你记一笔。
            </p>
        </div>
    );
}

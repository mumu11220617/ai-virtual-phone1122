import React from 'react';
import type { BandSleepStage } from "@/lib/life-record/lifeAiParser";

const STAGE_COLOR: Record<string, string> = {
    awake: '#f59e0b',
    light: '#93c5fd',
    deep: '#3b82f6',
    rem: '#a78bfa',
    sleeping: '#93c5fd',
    unknown: '#cbd5e1',
    out_of_bed: '#cbd5e1',
};

const STAGE_LABEL: Record<string, string> = {
    awake: '清醒',
    light: '浅睡',
    deep: '深睡',
    rem: 'REM',
    sleeping: '睡眠',
    unknown: '未分期',
    out_of_bed: '离床',
};

const fmtClock = (ms: number) => {
    const date = new Date(ms);
    return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
};

const fmtSpan = (ms: number) => {
    const minutes = Math.max(0, Math.round(ms / 60000));
    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    if (hours <= 0) return `${rest}分`;
    return rest ? `${hours}小时${rest}分` : `${hours}小时`;
};

/** 睡眠分期图：按时间顺序把各分期画成一条横条，附各分期合计。 */
const SleepStageChart: React.FC<{ stages: BandSleepStage[]; compact?: boolean }> = ({ stages, compact }) => {
    const clean = (stages || []).filter(stage => stage && stage.end > stage.start);
    if (!clean.length) return null;
    const total = clean.reduce((sum, stage) => sum + (stage.end - stage.start), 0);
    if (!total) return null;
    const start = Math.min(...clean.map(stage => stage.start));
    const end = Math.max(...clean.map(stage => stage.end));
    const totals = new Map<string, number>();
    for (const stage of clean) {
        totals.set(stage.type, (totals.get(stage.type) || 0) + (stage.end - stage.start));
    }

    return (
        <div className="mt-1.5 min-w-0">
            <div className="flex w-full h-2 rounded-full overflow-hidden" style={{ background: 'var(--lf-rule-soft)' }}>
                {clean.map((stage, index) => (
                    <div
                        key={index}
                        title={`${STAGE_LABEL[stage.type] || stage.type} ${fmtClock(stage.start)}~${fmtClock(stage.end)}`}
                        style={{
                            width: `${((stage.end - stage.start) / total) * 100}%`,
                            background: STAGE_COLOR[stage.type] || STAGE_COLOR.unknown,
                        }}
                    />
                ))}
            </div>
            {!compact && (
                <div className="flex flex-wrap justify-between items-center gap-x-2 mt-1 text-[10px]" style={{ color: 'var(--lf-muted)' }}>
                    <span className="tabular-nums">{fmtClock(start)}</span>
                    <span className="flex flex-wrap gap-x-2 gap-y-0.5">
                        {[...totals.entries()].map(([type, ms]) => (
                            <span key={type} className="inline-flex items-center gap-1">
                                <i
                                    className="inline-block rounded-full"
                                    style={{ width: 6, height: 6, background: STAGE_COLOR[type] || STAGE_COLOR.unknown }}
                                />
                                {STAGE_LABEL[type] || type} {fmtSpan(ms)}
                            </span>
                        ))}
                    </span>
                    <span className="tabular-nums">{fmtClock(end)}</span>
                </div>
            )}
        </div>
    );
};

export default SleepStageChart;

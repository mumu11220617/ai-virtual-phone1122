"use client";

// 囍临门婚庆公司 —— 婚姻档案 + 短信流水。

import { useEffect, useMemo, useState } from "react";
import { PageShell } from "@/components/ui/page-shell";
import { loadCharacters } from "@/lib/character-storage";
import { resolveUserIdentity } from "@/lib/settings-storage";
import {
    WEDDING_STAGES,
    WEDDING_STATUS_LABELS,
    buildLicenseSmsText,
    diffDaysIso,
    dropWeddingRecord,
    executeWeddingCommand,
    formatWeddingItems,
    todayIso,
} from "@/lib/wedding-engine";
import {
    WEDDING_UPDATED_EVENT,
    loadWeddingPrefs,
    loadWeddingRecords,
    saveWeddingRecord,
    updateWeddingPrefs,
} from "@/lib/wedding-storage";
import type { WeddingRecord } from "@/lib/wedding-types";

type Props = {
    onClose: () => void;
    initialCharacterId?: string | null;
};

const DAY_MS = 24 * 60 * 60 * 1000;

function formatSmsTime(at: number): string {
    try {
        return new Date(at).toLocaleString("zh-CN", {
            month: "2-digit",
            day: "2-digit",
            hour: "2-digit",
            minute: "2-digit",
        });
    } catch {
        return "";
    }
}

export function WeddingApp({ onClose, initialCharacterId }: Props) {
    const [characters] = useState(() => loadCharacters());
    const [records, setRecords] = useState<WeddingRecord[]>(() => loadWeddingRecords());
    const [selectedCharId, setSelectedCharId] = useState<string>(() => {
        if (initialCharacterId) return initialCharacterId;
        const saved = loadWeddingPrefs().lastCharacterId;
        const chars = loadCharacters();
        if (saved && chars.some(char => char.id === saved)) return saved;
        const firstWithRecord = loadWeddingRecords()[0]?.charId;
        return firstWithRecord || chars[0]?.id || "";
    });
    const [fastMode, setFastMode] = useState(() => loadWeddingPrefs().fastMode);
    const [copied, setCopied] = useState(false);
    const [confirmVoid, setConfirmVoid] = useState(false);
    const [nowMs, setNowMs] = useState(() => Date.now());

    useEffect(() => {
        const reload = () => setRecords(loadWeddingRecords());
        window.addEventListener(WEDDING_UPDATED_EVENT, reload);
        return () => window.removeEventListener(WEDDING_UPDATED_EVENT, reload);
    }, []);

    useEffect(() => {
        const timer = window.setInterval(() => setNowMs(Date.now()), 30_000);
        return () => window.clearInterval(timer);
    }, []);

    const record = useMemo(
        () => records.find(item => item.charId === selectedCharId) || null,
        [records, selectedCharId],
    );
    const character = characters.find(char => char.id === selectedCharId) || null;
    const displayCharName = record?.charName || character?.name || "角色";
    const userName = record?.userName || resolveUserIdentity(selectedCharId, "chat")?.name || "用户";

    const context = {
        characterId: selectedCharId,
        characterName: displayCharName,
        userName,
    };

    const runCommand = async (body: string, options?: { forceDivorce?: boolean }) => {
        if (!selectedCharId) return;
        await executeWeddingCommand(body, context, options);
        setRecords(loadWeddingRecords());
    };

    const updatePhone = (phone: string) => {
        if (!record) return;
        saveWeddingRecord({ ...record, userPhone: phone }, { silent: true });
        setRecords(loadWeddingRecords());
    };

    const smsText = record && record.licenseNo && record.licenseDate
        ? buildLicenseSmsText(record.userName, record.charName, record.licenseDate, record.licenseNo)
        : "";

    const phoneDigits = (record?.userPhone || "").replace(/[^\d+]/g, "");
    const smsHref = phoneDigits && smsText
        ? `sms:${phoneDigits}?body=${encodeURIComponent(smsText)}`
        : undefined;

    const copySms = async () => {
        if (!smsText) return;
        try {
            await navigator.clipboard.writeText(smsText);
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1800);
        } catch {
            setCopied(false);
        }
    };

    const today = todayIso();
    const weddingCountdown = record?.weddingDate ? diffDaysIso(today, record.weddingDate) : null;
    const coolingLeftDays = record?.divorce
        ? Math.max(0, Math.ceil((record.divorce.coolingEndsAt - nowMs) / DAY_MS))
        : null;
    const nextStage = record
        ? WEDDING_STAGES.find(stage => !record.doneStages.includes(stage.id))
        : undefined;
    const activeStatus = record
        ? record.status !== "divorced" && record.status !== "divorce_pending"
        : false;

    // 排序：有档案的角色靠前
    const orderedCharacters = useMemo(() => {
        const withRecord = new Set(records.map(item => item.charId));
        return [...characters].sort((a, b) => {
            const aHas = withRecord.has(a.id) ? 0 : 1;
            const bHas = withRecord.has(b.id) ? 0 : 1;
            return aHas - bHas;
        });
    }, [characters, records]);

    return (
        <PageShell title="囍临门婚庆公司" onBack={onClose} className="wd-page">
            <div className="wd-body">
                <div className="wd-watermark" aria-hidden="true">囍</div>
                <div className="wd-head">
                    <div>
                        <div className="wd-title">囍临门婚庆公司</div>
                        <div className="wd-subtitle">民国风 · 婚姻档案与短信流水</div>
                    </div>
                    <label className="wd-mode-toggle" title="测试快进：可直接办理离婚，跳过 30 天冷静期等待">
                        <input
                            type="checkbox"
                            checked={fastMode}
                            onChange={event => {
                                const next = event.target.checked;
                                setFastMode(next);
                                updateWeddingPrefs({ fastMode: next });
                            }}
                        />
                        <span>{fastMode ? "测试快进" : "正式模式"}</span>
                    </label>
                </div>

                <div className="wd-char-chips">
                    {orderedCharacters.map(char => {
                        const hasRecord = records.some(item => item.charId === char.id);
                        return (
                            <button
                                key={char.id}
                                type="button"
                                className={`wd-chip${char.id === selectedCharId ? " is-active" : ""}`}
                                onClick={() => {
                                    setSelectedCharId(char.id);
                                    setConfirmVoid(false);
                                    updateWeddingPrefs({ lastCharacterId: char.id });
                                }}
                            >
                                {hasRecord && <span className="wd-chip-dot" aria-hidden="true" />}
                                {char.name}
                            </button>
                        );
                    })}
                    {orderedCharacters.length === 0 && (
                        <span className="wd-muted">还没有角色</span>
                    )}
                </div>

                {!record ? (
                    <div className="wd-card wd-empty">
                        <div className="wd-empty-title">还没有婚档</div>
                        <p>
                            和 {displayCharName} 在聊天里聊到谈婚论嫁时，ta 会主动接住并开启议亲；
                            也可以让 ta 在回复末尾输出 <code>[[ACTION:WEDDING | 开始议亲]]</code>。
                        </p>
                        <p className="wd-muted">
                            流程：提亲 → 开庚 → 下聘 → 定婚期 → 领证 → 拜堂 → 婚宴 → 礼成 → 回门。
                            每一步都先在聊天里商量，定了再由 ta 填进档案。
                        </p>
                    </div>
                ) : (
                    <>
                        <div className="wd-card wd-profile-card">
                            <div className="wd-profile-head">
                                <div className="wd-profile-names">
                                    <span className="wd-name">{record.charName}</span>
                                    <span className="wd-amp">&amp;</span>
                                    <span className="wd-name">{record.userName}</span>
                                </div>
                                <span className="wd-status-badge" data-status={record.status}>
                                    {WEDDING_STATUS_LABELS[record.status]}
                                </span>
                            </div>
                            <div className="wd-profile-meta">
                                {record.weddingDate && (
                                    <span>
                                        婚期 {record.weddingDate}
                                        {record.status !== "divorced" && weddingCountdown !== null
                                            ? (weddingCountdown > 0
                                                ? ` · 还有 ${weddingCountdown} 天`
                                                : weddingCountdown === 0 ? " · 就是今天" : ` · 已过 ${Math.abs(weddingCountdown)} 天`)
                                            : ""}
                                    </span>
                                )}
                                {record.licenseDate && (
                                    <span>领证 {record.licenseDate}{record.licenseNo ? ` · ${record.licenseNo}` : ""}</span>
                                )}
                                {record.status === "divorce_pending" && coolingLeftDays !== null && (
                                    <span className="wd-danger-text">冷静期剩余 {coolingLeftDays} 天</span>
                                )}
                            </div>
                            {record.weddingDateReason && (
                                <div className="wd-reason">婚期理由：{record.weddingDateReason}</div>
                            )}
                        </div>

                        <div className="wd-card">
                            <div className="wd-section-title">流程时间轴</div>
                            <ol className="wd-timeline">
                                {WEDDING_STAGES.map(stage => {
                                    const done = record.doneStages.includes(stage.id);
                                    const isCurrent = !done && activeStatus && nextStage?.id === stage.id;
                                    return (
                                        <li key={stage.id} className={`wd-step${done ? " is-done" : ""}${isCurrent ? " is-current" : ""}`}>
                                            <span className="wd-step-mark">{done ? "✓" : ""}</span>
                                            <span className="wd-step-label">{stage.label}</span>
                                            {isCurrent && (
                                                <span className="wd-step-hint">在聊天里商定后由 TA 填档</span>
                                            )}
                                        </li>
                                    );
                                })}
                            </ol>
                        </div>

                        {(record.bridePrice || record.dowry) && (
                            <div className="wd-card wd-gift-card">
                                <div className="wd-section-title">聘礼与嫁妆</div>
                                <div className="wd-gift-grid">
                                    <div className="wd-gift-box">
                                        <div className="wd-gift-head">聘礼（{record.charName} 方）</div>
                                        {record.bridePrice ? (
                                            <>
                                                <div className="wd-gift-amount">{record.bridePrice.amount}</div>
                                                <div className="wd-gift-list">{formatWeddingItems(record.bridePrice.items)}</div>
                                            </>
                                        ) : (
                                            <div className="wd-muted">尚未议定</div>
                                        )}
                                    </div>
                                    <div className="wd-gift-box">
                                        <div className="wd-gift-head">嫁妆（{record.userName} 方）</div>
                                        {record.dowry ? (
                                            <>
                                                <div className="wd-gift-amount">{record.dowry.amount}</div>
                                                <div className="wd-gift-list">{formatWeddingItems(record.dowry.items)}</div>
                                            </>
                                        ) : (
                                            <div className="wd-muted">尚未议定</div>
                                        )}
                                    </div>
                                </div>
                            </div>
                        )}

                        {smsText && (
                            <div className="wd-card wd-sms-card">
                                <div className="wd-section-title">领证短信</div>
                                <div className="wd-sms-preview">{smsText}</div>
                                <label className="wd-field-label" htmlFor="wd-phone">手机号（领证短信收件人）</label>
                                <input
                                    id="wd-phone"
                                    className="wd-input"
                                    type="tel"
                                    inputMode="tel"
                                    placeholder="输入你的手机号"
                                    value={record.userPhone || ""}
                                    onChange={event => updatePhone(event.target.value)}
                                />
                                <div className="wd-sms-actions">
                                    {smsHref ? (
                                        <a className="wd-btn wd-btn-primary" href={smsHref}>发送短信</a>
                                    ) : (
                                        <button className="wd-btn wd-btn-primary" type="button" disabled>先填手机号</button>
                                    )}
                                    <button className="wd-btn" type="button" onClick={copySms}>
                                        {copied ? "已复制" : "复制文案"}
                                    </button>
                                </div>
                            </div>
                        )}

                        <div className="wd-card">
                            <div className="wd-section-title">婚册 · 信物</div>
                            {record.relics.length === 0 ? (
                                <div className="wd-muted">还没有信物。每一步议定后，这里会留下对应的婚册信物。</div>
                            ) : (
                                <div className="wd-relic-list">
                                    {[...record.relics].reverse().map(relic => (
                                        <details key={relic.id} className="wd-relic-item">
                                            <summary>
                                                <span className="wd-relic-title">{relic.title}</span>
                                                <span className="wd-relic-date">{relic.date}</span>
                                            </summary>
                                            <pre className="wd-relic-content">{relic.content}</pre>
                                        </details>
                                    ))}
                                </div>
                            )}
                        </div>

                        <div className="wd-card wd-sms-stream-card">
                            <div className="wd-section-title">短信流水</div>
                            {record.sms.length === 0 ? (
                                <div className="wd-muted">还没有短信。</div>
                            ) : (
                                <div className="wd-sms-stream">
                                    {[...record.sms].sort((a, b) => b.at - a.at).map(sms => (
                                        <div key={sms.id} className="wd-sms-row">
                                            <div className="wd-sms-row-head">
                                                <span className="wd-sms-from">【{sms.from}】</span>
                                                <span className="wd-sms-time">{formatSmsTime(sms.at)}</span>
                                            </div>
                                            <div className="wd-sms-text">{sms.text}</div>
                                        </div>
                                    ))}
                                </div>
                            )}
                        </div>

                        {record.pastMarriages?.length ? (
                            <div className="wd-card">
                                <div className="wd-section-title">过往婚姻</div>
                                {record.pastMarriages.map((past, index) => (
                                    <div key={index} className="wd-past-item">
                                        <span>拜堂：{past.marriedAt || "未记录"}</span>
                                        <span>离婚：{past.divorceDate || "未记录"}</span>
                                        {past.licenseNo && <span>证号：{past.licenseNo}</span>}
                                        {past.certificateText && (
                                            <details>
                                                <summary>婚书</summary>
                                                <pre className="wd-relic-content">{past.certificateText}</pre>
                                            </details>
                                        )}
                                    </div>
                                ))}
                            </div>
                        ) : null}

                        {record.status !== "divorced" && (
                            <div className="wd-card wd-divorce-card">
                                <div className="wd-section-title">离婚</div>
                                {record.status !== "divorce_pending" ? (
                                    <button
                                        className="wd-btn wd-btn-danger"
                                        type="button"
                                        onClick={() => runCommand("离婚申请")}
                                    >
                                        申请离婚（进入 30 天冷静期）
                                    </button>
                                ) : (
                                    <div className="wd-divorce-pending">
                                        <div className="wd-muted">
                                            冷静期至 {record.divorce ? new Date(record.divorce.coolingEndsAt).toLocaleDateString("zh-CN") : "—"}
                                            {coolingLeftDays !== null && `（剩余 ${coolingLeftDays} 天）`}
                                        </div>
                                        <div className="wd-sms-actions">
                                            <button
                                                className="wd-btn"
                                                type="button"
                                                onClick={() => runCommand("撤销离婚")}
                                            >
                                                撤销离婚
                                            </button>
                                            <button
                                                className="wd-btn wd-btn-danger"
                                                type="button"
                                                disabled={!fastMode && (coolingLeftDays ?? 1) > 0}
                                                onClick={() => runCommand("办理离婚", { forceDivorce: fastMode })}
                                            >
                                                {fastMode ? "办理离婚（测试快进）" : "办理离婚（冷静期满后）"}
                                            </button>
                                        </div>
                                    </div>
                                )}
                            </div>
                        )}

                        <div className="wd-void-row">
                            {confirmVoid ? (
                                <>
                                    <span className="wd-muted">确定作废 {record.charName} 的婚档？</span>
                                    <button
                                        className="wd-link-btn wd-link-danger"
                                        type="button"
                                        onClick={() => { dropWeddingRecord(record.charId); setConfirmVoid(false); }}
                                    >确定作废</button>
                                    <button className="wd-link-btn" type="button" onClick={() => setConfirmVoid(false)}>取消</button>
                                </>
                            ) : (
                                <button className="wd-link-btn" type="button" onClick={() => setConfirmVoid(true)}>
                                    作废本次婚档（测试重来）
                                </button>
                            )}
                        </div>
                    </>
                )}
            </div>
        </PageShell>
    );
}

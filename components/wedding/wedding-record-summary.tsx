"use client";

// 角色档案 / 个人档案里复用的「婚姻」档案摘要。

import { useEffect, useState } from "react";
import { loadWeddingRecords, loadWeddingRecord, WEDDING_UPDATED_EVENT } from "@/lib/wedding-storage";
import { WEDDING_STATUS_LABELS, formatWeddingItems, todayIso, diffDaysIso } from "@/lib/wedding-engine";
import type { WeddingRecord } from "@/lib/wedding-types";

function formatRelicDate(date: string): string {
    return date || "";
}

function MarriageRelicList({ record }: { record: WeddingRecord }) {
    if (record.relics.length === 0) return <p className="wd-muted">暂无信物</p>;
    return (
        <div className="wd-relic-list">
            {record.relics.map(relic => (
                <details key={relic.id} className="wd-relic-item">
                    <summary>
                        <span className="wd-relic-title">{relic.title}</span>
                        <span className="wd-relic-date">{formatRelicDate(relic.date)}</span>
                    </summary>
                    <pre className="wd-relic-content">{relic.content}</pre>
                </details>
            ))}
        </div>
    );
}

function MarriageDates({ record }: { record: WeddingRecord }) {
    return (
        <div className="wd-dates">
            {record.weddingDate && (
                <span>婚期：{record.weddingDate}
                    {record.status !== "divorced" ? `（${diffDaysIso(todayIso(), record.weddingDate) >= 0 ? "还有 " + diffDaysIso(todayIso(), record.weddingDate) + " 天" : "已过"}）` : ""}
                </span>
            )}
            {record.licenseDate && <span>领证：{record.licenseDate}{record.licenseNo ? ` · ${record.licenseNo}` : ""}</span>}
            {record.ceremonyDate && <span>拜堂：{record.ceremonyDate}</span>}
        </div>
    );
}

export function WeddingRecordSummary({ characterId, perspective }: { characterId: string; perspective: "character" | "user" }) {
    const [record, setRecord] = useState<WeddingRecord | null>(() => loadWeddingRecord(characterId));

    useEffect(() => {
        const reload = () => setRecord(loadWeddingRecord(characterId));
        reload();
        window.addEventListener(WEDDING_UPDATED_EVENT, reload);
        return () => window.removeEventListener(WEDDING_UPDATED_EVENT, reload);
    }, [characterId]);

    if (!record) {
        return <p className="wd-empty-inline">{perspective === "character" ? "尚无婚姻档案" : "尚无婚姻记录"}</p>;
    }

    return (
        <div className="wd-summary">
            <div className="wd-summary-head">
                <span className="wd-status-badge" data-status={record.status}>{WEDDING_STATUS_LABELS[record.status]}</span>
                <span className="wd-spouse">
                    {perspective === "character" ? `配偶：${record.userName}` : `配偶：${record.charName}`}
                </span>
            </div>
            <MarriageDates record={record} />
            {(record.bridePrice || record.dowry) && (
                <div className="wd-gift-block">
                    {record.bridePrice && (
                        <div>
                            <span className="wd-gift-label">聘礼</span>
                            <span>{record.bridePrice.amount}</span>
                            <span className="wd-gift-items">{formatWeddingItems(record.bridePrice.items)}</span>
                        </div>
                    )}
                    {record.dowry && (
                        <div>
                            <span className="wd-gift-label">嫁妆</span>
                            <span>{record.dowry.amount}</span>
                            <span className="wd-gift-items">{formatWeddingItems(record.dowry.items)}</span>
                        </div>
                    )}
                </div>
            )}
            {record.certificateText && (
                <details className="wd-cert">
                    <summary>婚书</summary>
                    <pre className="wd-relic-content">{record.certificateText}</pre>
                </details>
            )}
            <div className="wd-summary-sub">婚册信物</div>
            <MarriageRelicList record={record} />
            {record.pastMarriages?.length ? (
                <div className="wd-past">
                    <div className="wd-summary-sub">过往婚姻（{record.pastMarriages.length}）</div>
                    {record.pastMarriages.map((past, index) => (
                        <div key={index} className="wd-past-item">
                            <span>拜堂：{past.marriedAt || "未记录"}</span>
                            <span>离婚：{past.divorceDate || "未记录"}</span>
                            {past.licenseNo && <span>证号：{past.licenseNo}</span>}
                        </div>
                    ))}
                </div>
            ) : null}
        </div>
    );
}

export function WeddingUserCard() {
    const [records, setRecords] = useState<WeddingRecord[]>(() => loadWeddingRecords());

    useEffect(() => {
        const reload = () => setRecords(loadWeddingRecords());
        reload();
        window.addEventListener(WEDDING_UPDATED_EVENT, reload);
        return () => window.removeEventListener(WEDDING_UPDATED_EVENT, reload);
    }, []);

    const sorted = [...records].sort((a, b) => b.updatedAt - a.updatedAt);

    const openWedding = (characterId: string) => {
        window.dispatchEvent(new CustomEvent("open-app", {
            detail: { appId: "wedding", characterId },
        }));
    };

    return (
        <div className="wd-user-card">
            {sorted.length === 0 ? (
                <p className="wd-empty-inline">尚无婚姻记录。在聊天里谈到婚嫁，对方主动议亲后这里会出现档案。</p>
            ) : (
                sorted.map(record => (
                    <button
                        key={record.charId}
                        type="button"
                        className="wd-user-card-row"
                        onClick={() => openWedding(record.charId)}
                    >
                        <div className="wd-user-card-main">
                            <span className="wd-status-badge" data-status={record.status}>{WEDDING_STATUS_LABELS[record.status]}</span>
                            <span className="wd-spouse">配偶：{record.charName}</span>
                        </div>
                        <MarriageDates record={record} />
                        {record.dowry && (
                            <div className="wd-gift-block">
                                <div>
                                    <span className="wd-gift-label">嫁妆</span>
                                    <span>{record.dowry.amount}</span>
                                    <span className="wd-gift-items">{formatWeddingItems(record.dowry.items)}</span>
                                </div>
                            </div>
                        )}
                    </button>
                ))
            )}
        </div>
    );
}

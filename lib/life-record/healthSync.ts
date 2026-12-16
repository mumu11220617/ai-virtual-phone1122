import { DB } from "./db";
import { getLocalDateKey } from "./localDate";
import { hasHealthConnectPermission, isHealthConnectSupported, readHealthConnectDay } from "./healthConnect";
import type { LifeRecord } from "./types";

/** 把某天的 Health Connect 数据同步成生活记录（幂等：同一天只有两条自动记录）。 */
export async function syncHealthConnectDayToLifeRecord(dateKey: string = getLocalDateKey()): Promise<boolean> {
    if (!isHealthConnectSupported() || !hasHealthConnectPermission()) return false;
    const day = await readHealthConnectDay(dateKey);
    const hasAny = !!(day.steps || day.activeKcal || day.exerciseMinutes || day.sleepDurationMin || day.sleepAt);
    if (!hasAny) return false;

    const existing = await DB.getAllLifeRecords();
    const manualBand = existing.some(r =>
        r.date === dateKey
        && r.recordedBy === "user"
        && ((r.module === "exercise" && r.kind === "band_summary" && !r.id.startsWith("hc-auto-"))
            || (r.module === "sleep" && r.kind === "band_sleep" && !r.id.startsWith("hc-auto-"))),
    );
    if (manualBand) return false;

    const entries: LifeRecord[] = [];
    if (day.steps || day.activeKcal || day.exerciseMinutes) {
        entries.push({
            id: `hc-auto-${dateKey}-exercise`,
            module: "exercise",
            kind: "band_summary",
            date: dateKey,
            timestamp: Date.now(),
            payload: {
                activity: "Health Connect 活动汇总",
                ...(day.steps ? { steps: day.steps } : {}),
                ...(day.activeKcal ? { activeKcal: day.activeKcal } : {}),
                ...(day.exerciseMinutes ? { duration: `${day.exerciseMinutes}分钟` } : {}),
            },
            recordedBy: "user",
            reviewStatus: "confirmed",
        });
    }
    if (day.sleepDurationMin || (day.sleepAt && day.wakeAt)) {
        entries.push({
            id: `hc-auto-${dateKey}-sleep`,
            module: "sleep",
            kind: "band_sleep",
            date: dateKey,
            timestamp: Date.now(),
            payload: {
                ...(day.sleepDurationMin ? { durationMin: day.sleepDurationMin } : {}),
                ...(day.sleepAt ? { sleepAt: day.sleepAt } : {}),
                ...(day.wakeAt ? { wakeAt: day.wakeAt } : {}),
                ...(Array.isArray((day as any).stages) && (day as any).stages.length ? { stages: (day as any).stages } : {}),
                note: "Health Connect 自动同步",
                source: "health_connect",
            },
            recordedBy: "user",
            reviewStatus: "confirmed",
        });
    }
    if (entries.length === 0) return false;

    const toSave = entries.filter(entry => {
        const prev = existing.find(r => r.id === entry.id);
        if (!prev) return true;
        return JSON.stringify(prev.payload) !== JSON.stringify(entry.payload) || prev.date !== entry.date;
    });
    if (toSave.length === 0) return false;
    await DB.saveLifeRecords(toSave);
    if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("life-record-auto-synced"));
    }
    return true;
}

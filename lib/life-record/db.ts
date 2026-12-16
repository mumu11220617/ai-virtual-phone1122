// 生活记录 App 的持久化适配层：用 float 的 kv-db 存原糯米机 DB 的数据表。
import { kvGet, kvSet, registerKvMigration } from "@/lib/kv-db";
import { isRecordableLifeDate } from "./localDate";
import type {
    BankTransaction,
    LifeRecord,
    LifeRecordSettings,
    MedPlan,
    Task,
    WorkoutRoutine,
} from "./types";

const KEYS = {
    records: "ai_phone_life_records_v1",
    plans: "ai_phone_life_med_plans_v1",
    tasks: "ai_phone_life_tasks_v1",
    routines: "ai_phone_life_routines_v1",
    settings: "ai_phone_life_settings_v1",
    txs: "ai_phone_life_transactions_v1",
    bank: "ai_phone_life_bank_state_v1",
    messages: "ai_phone_life_messages_v1",
};
Object.values(KEYS).forEach(key => registerKvMigration(key));

type ListStore<T> = { items: T[] };

function readList<T>(key: string): T[] {
    if (typeof window === "undefined") return [];
    try {
        const raw = kvGet(key);
        if (!raw) return [];
        const parsed = JSON.parse(raw) as ListStore<T> | T[];
        if (Array.isArray(parsed)) return parsed;
        return Array.isArray(parsed.items) ? parsed.items : [];
    } catch {
        return [];
    }
}

function writeList<T>(key: string, items: T[]): void {
    if (typeof window === "undefined") return;
    kvSet(key, JSON.stringify({ items }));
}

function readObject<T>(key: string): T | null {
    if (typeof window === "undefined") return null;
    try {
        const raw = kvGet(key);
        return raw ? JSON.parse(raw) as T : null;
    } catch {
        return null;
    }
}

function writeObject<T>(key: string, value: T): void {
    if (typeof window === "undefined") return;
    kvSet(key, JSON.stringify(value));
}

type BankFullState = { config?: { currencySymbol?: string } } & Record<string, unknown>;

export const DB = {
    // ── Life records ──
    getAllLifeRecords: async (): Promise<LifeRecord[]> => readList<LifeRecord>(KEYS.records),
    getLifeRecordById: async (id: string): Promise<LifeRecord | null> =>
        readList<LifeRecord>(KEYS.records).find(record => record.id === id) || null,
    saveLifeRecord: async (record: LifeRecord): Promise<void> => DB.saveLifeRecords([record]),
    saveLifeRecords: async (records: LifeRecord[]): Promise<void> => {
        if (records.some(record => !isRecordableLifeDate(record.date))) {
            throw new Error("请选择今天或更早的记录日期");
        }
        const items = readList<LifeRecord>(KEYS.records);
        const map = new Map(items.map(item => [item.id, item]));
        for (const record of records) map.set(record.id, record);
        writeList(KEYS.records, [...map.values()]);
    },
    deleteLifeRecord: async (id: string): Promise<void> => {
        writeList(KEYS.records, readList<LifeRecord>(KEYS.records).filter(item => item.id !== id));
    },
    correctPeriodDay: async (
        date: string,
        expectedIds: string[],
        replacement: LifeRecord | null,
        append = false,
    ): Promise<void> => {
        if (!isRecordableLifeDate(date) || (replacement && (
            replacement.date !== date || replacement.module !== "period"
            || !["start", "end"].includes(replacement.kind)
        ))) throw new Error("经期记录日期或类型有误");
        const items = readList<LifeRecord>(KEYS.records);
        const active = items.filter(r => r.date === date && r.module === "period" && r.reviewStatus !== "rejected");
        const expected = new Set(expectedIds);
        if (active.length !== expected.size || active.some(r => !expected.has(r.id))) {
            throw new Error("这一天的记录刚刚有变动，请重新核对");
        }
        const activeIds = new Set(active.map(r => r.id));
        let next = append ? items : items.filter(r => !activeIds.has(r.id));
        if (replacement) {
            next = [...next, replacement];
        } else if (!append) {
            next = next.filter(r => !activeIds.has(r.id));
        }
        writeList(KEYS.records, next);
    },

    // ── Med plans ──
    getAllMedPlans: async (): Promise<MedPlan[]> => readList<MedPlan>(KEYS.plans),
    saveMedPlan: async (plan: MedPlan): Promise<void> => {
        const items = readList<MedPlan>(KEYS.plans);
        const next = items.filter(item => item.id !== plan.id);
        next.push(plan);
        writeList(KEYS.plans, next);
    },
    deleteMedPlan: async (id: string): Promise<void> => {
        writeList(KEYS.plans, readList<MedPlan>(KEYS.plans).filter(item => item.id !== id));
    },

    // ── Settings ──
    getLifeRecordSettings: async (): Promise<LifeRecordSettings | null> => readObject<LifeRecordSettings>(KEYS.settings),
    saveLifeRecordSettings: async (settings: LifeRecordSettings): Promise<void> => {
        writeObject(KEYS.settings, { ...settings, id: "main" });
    },

    // ── Workout routines ──
    getAllWorkoutRoutines: async (): Promise<WorkoutRoutine[]> =>
        readList<WorkoutRoutine>(KEYS.routines).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)),
    saveWorkoutRoutine: async (routine: WorkoutRoutine): Promise<void> => {
        const items = readList<WorkoutRoutine>(KEYS.routines);
        const next = items.filter(item => item.id !== routine.id);
        next.push(routine);
        writeList(KEYS.routines, next);
    },
    deleteWorkoutRoutine: async (id: string): Promise<void> => {
        writeList(KEYS.routines, readList<WorkoutRoutine>(KEYS.routines).filter(item => item.id !== id));
    },

    // ── Tasks ──
    getAllTasks: async (): Promise<Task[]> => readList<Task>(KEYS.tasks),
    saveTask: async (task: Task, expected?: Task): Promise<void> => {
        const items = readList<Task>(KEYS.tasks);
        if (expected) {
            const current = items.find(item => item.id === expected.id);
            if (current && JSON.stringify(current) !== JSON.stringify(expected)) {
                throw new Error("任务已被修改，请刷新后重试");
            }
        }
        const next = items.filter(item => item.id !== task.id);
        next.push(task);
        writeList(KEYS.tasks, next);
        if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("time-contract-changed"));
    },
    deleteTask: async (id: string): Promise<void> => {
        writeList(KEYS.tasks, readList<Task>(KEYS.tasks).filter(item => item.id !== id));
        if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("time-contract-changed"));
    },

    // ── Bank / ledger ──
    getBankState: async (): Promise<BankFullState | null> => {
        const stored = readObject<BankFullState>(KEYS.bank);
        return stored || { config: { currencySymbol: "¥" } };
    },
    getAllTransactions: async (): Promise<BankTransaction[]> => readList<BankTransaction>(KEYS.txs),
    saveTransaction: async (tx: BankTransaction): Promise<void> => {
        const items = readList<BankTransaction>(KEYS.txs);
        const next = items.filter(item => item.id !== tx.id);
        next.push(tx);
        writeList(KEYS.txs, next);
    },
    deleteTransaction: async (id: string): Promise<void> => {
        writeList(KEYS.txs, readList<BankTransaction>(KEYS.txs).filter(item => item.id !== id));
    },

    // ── Messages（生活卡片用的轻量存储，不参与糯米机式聊天库）────
    saveMessage: async (message: Record<string, any>): Promise<void> => {
        const items = readList<Record<string, any>>(KEYS.messages);
        if (message.id) {
            const filtered = items.filter(item => item.id !== message.id);
            filtered.push(message);
            writeList(KEYS.messages, filtered);
        } else {
            items.push({ ...message, id: `life_msg_${Date.now()}_${Math.random().toString(36).slice(2, 7)}` });
            writeList(KEYS.messages, items);
        }
    },
    updateMessageMetadata: async (id: string, updater: (prev: any) => any): Promise<void> => {
        const items = readList<Record<string, any>>(KEYS.messages);
        const next = items.map(item => item.id === id ? { ...item, metadata: updater(item.metadata) } : item);
        writeList(KEYS.messages, next);
    },
};

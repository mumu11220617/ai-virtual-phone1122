"use client";

// 把糯米机 useOS() 里生活记录用到的字段适配到 float 现有数据源。
import { loadCharacters } from "@/lib/character-storage";
import { loadApiConfigs, loadBindingConfig, resolveBinding, resolveUserIdentity } from "@/lib/settings-storage";

export type LifeOsAdapter = {
    closeApp: () => void;
    addToast: (message: string, type?: "info" | "success" | "error") => void;
    characters: any[];
    userProfile: { name: string; [key: string]: any };
    groups: any[];
    realtimeConfig: any;
    apiConfig: any;
    openApp: (appId: string) => void;
};

let closeHandler: (() => void) | null = null;

export function setLifeRecordCloseHandler(fn: (() => void) | null): void {
    closeHandler = fn;
}

export function useOS(): LifeOsAdapter {
    const characters = loadCharacters().map(char => ({
        ...char,
        avatar: char.avatar || "",
        lifeRecordEnabled: (char as any).lifeRecordEnabled === true,
        lifeRecordTodoEnabled: (char as any).lifeRecordTodoEnabled,
        lifeRecordDietEnabled: (char as any).lifeRecordDietEnabled,
        lifeRecordExerciseEnabled: (char as any).lifeRecordExerciseEnabled,
        lifeRecordWaterEnabled: (char as any).lifeRecordWaterEnabled,
        lifeRecordSleepEnabled: (char as any).lifeRecordSleepEnabled,
        lifeRecordPeriodEnabled: (char as any).lifeRecordPeriodEnabled,
        lifeRecordMedEnabled: (char as any).lifeRecordMedEnabled,
        lifeRecordExpenseEnabled: (char as any).lifeRecordExpenseEnabled,
        lifeRecordCustomEnabled: (char as any).lifeRecordCustomEnabled,
    }));

    const identity = resolveUserIdentity(undefined, "chat");
    const userProfile = { name: identity?.name || "我", ...(identity || {}) };

    let apiConfig: any = null;
    try {
        const configs = loadApiConfigs();
        const bindings = loadBindingConfig();
        const slot = resolveBinding(bindings, undefined, "chat");
        const selected = configs.find(config => config.id === slot.apiConfigId) || configs[0];
        if (selected) {
            apiConfig = {
                ...selected,
                baseUrl: selected.baseUrl || "",
                apiKey: selected.apiKey || "",
                model: selected.defaultModel || "",
                apiType: "openai",
            };
        }
    } catch { /* ignore */ }

    return {
        closeApp: () => closeHandler?.(),
        addToast: (message, type = "info") => {
            if (typeof window !== "undefined") {
                window.dispatchEvent(new CustomEvent("life-record-toast", { detail: { message, type } }));
            }
        },
        characters,
        userProfile,
        groups: [],
        realtimeConfig: {},
        apiConfig,
        openApp: (appId: string) => {
            if (typeof window === "undefined") return;
            if (appId === "bank" || appId === "wallet") {
                window.dispatchEvent(new CustomEvent("life-record-toast", { detail: { message: "记账就在「生活记录 · 记账」里～", type: "info" } }));
                return;
            }
            window.dispatchEvent(new CustomEvent("open-app", { detail: { appId } }));
        },
    };
}

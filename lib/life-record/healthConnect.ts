// Health Connect 适配：APK 原生桥（window.AndroidHealth）→ 读取当日步数/睡眠/消耗/锻炼。

export interface HealthConnectStage { type: string; start: number; end: number }
export interface HealthConnectDay {
    date: string;
    steps?: number;
    activeKcal?: number;
    exerciseMinutes?: number;
    sleepDurationMin?: number;
    sleepAt?: string;
    wakeAt?: string;
    sleepStages?: HealthConnectStage[];
    stages?: HealthConnectStage[];
}

type HealthCallback = (payload: string) => void;

function getBridge(): any {
    if (typeof window === "undefined") return null;
    return (window as any).AndroidHealth || null;
}

function registerCallback(id: string, resolve: (value: any) => void, reject: (err: Error) => void): void {
    if (typeof window === "undefined") return;
    const host = window as any;
    if (!host.__floatHealthCallbacks) host.__floatHealthCallbacks = {};
    const cb: HealthCallback = (payload: string) => {
        try { delete host.__floatHealthCallbacks[id]; } catch { /* ignore */ }
        try {
            const data = typeof payload === "string" ? JSON.parse(payload) : payload;
            if (data && data.error) {
                if (data.error === "permission") reject(new Error("未授予 Health Connect 权限"));
                else if (data.error === "permission_settings") reject(new Error("已打开 Health Connect 权限页：请允许 float 读取步数、睡眠、活动消耗、锻炼，然后回来再点一次读取"));
                else if (data.error === "unsupported") reject(new Error("这台设备的系统/APK 不支持 Health Connect 读取（需要 Android 14+ 的 float APK）"));
                else reject(new Error(String(data.error)));
                return;
            }
            resolve(data);
        } catch (err) {
            reject(err instanceof Error ? err : new Error(String(err)));
        }
    };
    host.__floatHealthCallbacks[id] = cb;
    window.setTimeout(() => {
        if (host.__floatHealthCallbacks && host.__floatHealthCallbacks[id] === cb) {
            delete host.__floatHealthCallbacks[id];
            reject(new Error("Health Connect 读取超时"));
        }
    }, 20_000);
}

function callNative(method: string, ...args: any[]): Promise<any> {
    return new Promise((resolve, reject) => {
        const bridge = getBridge();
        if (!bridge || typeof bridge[method] !== "function") {
            reject(new Error("当前环境不支持 Health Connect 读取（需要 float APK）"));
            return;
        }
        const id = `hc_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        registerCallback(id, resolve, reject);
        try {
            bridge[method](id, ...args);
        } catch (err) {
            try { delete (window as any).__floatHealthCallbacks[id]; } catch { /* ignore */ }
            reject(err instanceof Error ? err : new Error(String(err)));
        }
    });
}

export function isHealthConnectSupported(): boolean {
    try {
        const bridge = getBridge();
        return Boolean(bridge && typeof bridge.isSupported === "function" && bridge.isSupported());
    } catch {
        return false;
    }
}

export function hasHealthConnectPermission(): boolean {
    try {
        const bridge = getBridge();
        return Boolean(bridge && typeof bridge.hasPermissions === "function" && bridge.hasPermissions());
    } catch {
        return false;
    }
}

export function requestHealthConnectPermission(): Promise<boolean> {
    return new Promise((resolve) => {
        const bridge = getBridge();
        if (!bridge || typeof bridge.requestPermissions !== "function") {
            resolve(false);
            return;
        }
        const id = `hcp_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        registerCallback(
            id,
            (data) => resolve(Boolean(data && data.granted)),
            () => resolve(false),
        );
        try {
            bridge.requestPermissions(id);
        } catch {
            resolve(false);
        }
    });
}

export async function readHealthConnectDay(dateKey: string): Promise<HealthConnectDay> {
    if (!isHealthConnectSupported()) {
        throw new Error("当前环境不支持 Health Connect 读取（需要 Android 14+ 的 float APK）");
    }
    if (!hasHealthConnectPermission()) {
        const granted = await requestHealthConnectPermission();
        if (!granted) throw new Error("未授予 Health Connect 权限");
    }
    const data = await callNative("readDay", dateKey);
    return { date: dateKey, ...(data || {}) } as HealthConnectDay;
}

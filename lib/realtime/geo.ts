export interface GeoResult { longitude: number; latitude: number; accuracy: number; }
export class DevicePositionError extends Error {
    constructor(message: string, public readonly code: number) { super(message); }
}
export function describeDevicePositionError(error: unknown): string {
    const code = (error as { code?: number } | undefined)?.code;
    if (code === 0) return '当前环境不支持设备定位，请换浏览器或在手机上使用。';
    if (code === 1) return '没有定位权限。请到系统设置里允许 float 使用定位。';
    if (code === 2) return '设备没有取得坐标。请检查系统定位服务；室内可到窗边重试，打开 Wi-Fi 可以辅助定位。';
    if (code === 3) return '设备定位超时，还没有拿到坐标。请检查定位权限和系统定位服务，并到窗边或室外重试。';
    if (code === 4) return '当前页面不是安全连接，无法申请定位权限。';
    if (code === 5) return '当前页面的权限策略禁止定位。';
    return '没有取得设备坐标，请检查定位权限和系统定位，或在手机上重试。';
}
const getPositionViaNavigator = (highAccuracy = true, timeout = 8000, signal?: AbortSignal): Promise<GeoResult> => {
    signal?.throwIfAborted();
    if (globalThis.isSecureContext === false) throw new DevicePositionError('需要安全连接', 4);
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
        throw new DevicePositionError('当前环境不支持定位, 请选城市或手输坐标', 0);
    }
    return new Promise<GeoResult>((resolve, reject) => {
        let settled = false;
        const finish = (cb: () => void) => { if (settled) return; settled = true; clearTimeout(timer); signal?.removeEventListener('abort', onAbort); cb(); };
        const onAbort = () => finish(() => reject(new DevicePositionError('已取消', 3)));
        const timer = setTimeout(() => finish(() => reject(new DevicePositionError('设备定位超时', 3))), timeout + 1000);
        signal?.addEventListener('abort', onAbort, { once: true });
        try {
            navigator.geolocation.getCurrentPosition(
                pos => finish(() => resolve({
                    longitude: pos.coords.longitude,
                    latitude: pos.coords.latitude,
                    accuracy: pos.coords.accuracy ?? 99999,
                })),
                err => finish(() => reject(new DevicePositionError('设备定位失败', err.code))),
                { enableHighAccuracy: highAccuracy, timeout, maximumAge: 0 }
            );
        } catch (error) {
            finish(() => reject(new DevicePositionError('设备定位失败', (error as Error)?.name === 'SecurityError' ? 1 : 2)));
        }
    });
};
const getFreshBrowserPosition = async (retry: boolean, signal?: AbortSignal): Promise<GeoResult> => {
    try { return await getPositionViaNavigator(true, retry ? 15000 : 8000, signal); }
    catch (error) {
        signal?.throwIfAborted();
        if (!retry || !(error instanceof DevicePositionError) || ![2, 3].includes(error.code)) throw error;
        return getPositionViaNavigator(false, 8000, signal);
    }
};
export const getCurrentPositionSmart = async (options?: { quiet?: boolean; retry?: boolean; signal?: AbortSignal }): Promise<GeoResult> => {
    options?.signal?.throwIfAborted();
    return getFreshBrowserPosition(options?.retry === true, options?.signal);
};

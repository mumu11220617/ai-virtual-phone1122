export function formatUnknownError(error: unknown, fallback = '未知错误'): string {
    if (error == null) return fallback;
    if (typeof error === 'string') return error.trim() || fallback;
    if (error instanceof Error) return error.message || fallback;
    try {
        const obj = error as Record<string, unknown>;
        const msg = obj.message ?? obj.msg ?? obj.error;
        if (typeof msg === 'string' && msg.trim()) return msg.trim();
        if (msg && typeof msg === 'object') {
            const inner = (msg as Record<string, unknown>).message ?? (msg as Record<string, unknown>).msg;
            if (typeof inner === 'string') return inner;
        }
        return JSON.stringify(error).slice(0, 200);
    } catch {
        return fallback;
    }
}
export function cleanErrorStack(stack: string): string {
    return stack || '';
}

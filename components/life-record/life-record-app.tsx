import React, { useCallback, useEffect, useRef, useState } from 'react';
import { LifeRecordModule, LifeRecordThemeId } from '@/lib/life-record/types';
import LifeRecordPanel from "./LifeRecordPanel";
import { FourPointStar, LifeIcons } from "./OrnatePrimitives";
import { hasHealthConnectPermission, isHealthConnectSupported } from "@/lib/life-record/healthConnect";
import { syncHealthConnectDayToLifeRecord } from "@/lib/life-record/healthSync";

const VALID_MODULES = new Set<string>([
    'overview',
    'todo',
    'diet',
    'exercise',
    'custom',
    'water',
    'sleep',
    'period',
    'med',
    'expense',
]);

const PALETTE_SWATCHES: ReadonlyArray<{ id: LifeRecordThemeId; label: string; dot: string; bg: string }> = [
    { id: 'mizuiro', label: '冰透水色', dot: '#68a8dc', bg: '#dff0fc' },
    { id: 'lilac', label: '薄雾丁香', dot: '#8b7ac9', bg: '#e9e4fa' },
    { id: 'sakura', label: '初樱奶粉', dot: '#de879e', bg: '#fce4ec' },
    { id: 'mint', label: '海盐薄荷', dot: '#4ea892', bg: '#daf5ec' },
    { id: 'peach', label: '白桃乌龙', dot: '#de8568', bg: '#ffe8de' },
    { id: 'butter', label: '奶盐柠檬', dot: '#c79c3e', bg: '#fbf1cc' },
    { id: 'starlight', label: '星夜雾蓝', dot: '#6577bf', bg: '#dde4f8' },
    { id: 'ios', label: '云朵纯白', dot: '#6382b8', bg: '#e9edf5' },
];

const LifeRecordApp: React.FC<{ onClose?: () => void }> = ({ onClose }) => {
    const [todoLaunch, setTodoLaunch] = useState(0);
    const [launchModule, setLaunchModule] = useState<'overview' | LifeRecordModule | null>(null);
    const [futureDay, setFutureDay] = useState(false);
    const [bandTrigger, setBandTrigger] = useState(0);
    const [hiddenCount, setHiddenCount] = useState(0);
    const [themeId, setThemeId] = useState<LifeRecordThemeId>('mizuiro');
    const [paletteOpen, setPaletteOpen] = useState(false);
    const [toasts, setToasts] = useState<Array<{ id: string; message: string; type: string }>>([]);
    useEffect(() => {
        const onToast = (e: Event) => {
            const detail = (e as CustomEvent).detail || {};
            const item = { id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, message: String(detail.message || ""), type: String(detail.type || "info") };
            if (!item.message) return;
            setToasts(prev => [...prev.slice(-2), item]);
            window.setTimeout(() => setToasts(prev => prev.filter(t => t.id !== item.id)), 2600);
        };
        window.addEventListener("life-record-toast", onToast);
        return () => window.removeEventListener("life-record-toast", onToast);
    }, []);

    useEffect(() => {
        let cancelled = false;
        const runSync = () => {
            if (cancelled) return;
            if (!isHealthConnectSupported() || !hasHealthConnectPermission()) return;
            void syncHealthConnectDayToLifeRecord().catch(() => {});
        };
        runSync();
        const timer = window.setInterval(runSync, 30 * 60 * 1000);
        const onVisible = () => { if (document.visibilityState === "visible") runSync(); };
        document.addEventListener("visibilitychange", onVisible);
        return () => {
            cancelled = true;
            window.clearInterval(timer);
            document.removeEventListener("visibilitychange", onVisible);
        };
    }, []);

    const openRestoreRef = useRef<(() => void) | null>(null);
    const applyThemeRef = useRef<((next: LifeRecordThemeId) => void) | null>(null);
    const paletteWrapRef = useRef<HTMLDivElement | null>(null);

    useEffect(() => {
        if (!paletteOpen) return;
        const onDocDown = (e: PointerEvent) => {
            if (paletteWrapRef.current && !paletteWrapRef.current.contains(e.target as Node)) {
                setPaletteOpen(false);
            }
        };
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') setPaletteOpen(false);
        };
        document.addEventListener('pointerdown', onDocDown);
        document.addEventListener('keydown', onKey);
        return () => {
            document.removeEventListener('pointerdown', onDocDown);
            document.removeEventListener('keydown', onKey);
        };
    }, [paletteOpen]);

    const handleHiddenCountChange = useCallback((count: number, openRestore: () => void) => {
        setHiddenCount(count);
        openRestoreRef.current = openRestore;
    }, []);

    const handleThemeSync = useCallback((nextTheme: LifeRecordThemeId, applyFn: (next: LifeRecordThemeId) => void) => {
        setThemeId(nextTheme);
        applyThemeRef.current = applyFn;
    }, []);

    const selectPalette = (next: LifeRecordThemeId) => {
        setThemeId(next);
        applyThemeRef.current?.(next);
        setPaletteOpen(false);
    };

    const activeSwatch = PALETTE_SWATCHES.find(s => s.id === themeId) || PALETTE_SWATCHES[0];

    return (
        <div
            data-life-theme={themeId}
            className="sully-life-folio lf-parchment-page relative overflow-hidden h-full w-full flex flex-col animate-fade-in"
        >
            {/* 顶部半透磨砂手账页眉（自理安全区 --chrome-top） */}
            <header
                className="shrink-0 relative border-b backdrop-blur-md"
                style={{
                    zIndex: 40,
                    paddingTop: 'var(--chrome-top, var(--safe-top, var(--page-header-safe-top, 48px)))',
                    background: 'var(--lf-header-bg)',
                    borderColor: 'rgba(255, 255, 255, 0.78)',
                }}
            >
                <div className="flex items-center justify-between px-3.5 py-2.5 gap-2">
                    <div className="flex items-center gap-1 min-w-0">
                        <button
                            type="button"
                            aria-label="返回桌面"
                            onClick={() => onClose?.()}
                            className="p-1.5 -ml-1 rounded-full hover:bg-white/60 active:scale-90 transition-transform"
                            style={{ color: 'var(--lf-crimson)' }}
                        >
                            <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor" className="w-5 h-5">
                                <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 19.5 8.25 12l7.5-7.5" />
                            </svg>
                        </button>
                        <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                                <h1
                                    className="text-[15.5px] font-bold leading-tight truncate"
                                    style={{ color: 'var(--lf-ink)' }}
                                >
                                    生活记录
                                </h1>
                                <FourPointStar size={8} color="var(--lf-brass)" />
                            </div>
                        </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                        {hiddenCount > 0 && (
                            <button
                                type="button"
                                onClick={() => openRestoreRef.current?.()}
                                className="px-2.5 py-1 text-[10.5px] font-bold lf-btn-brass bg-white/80"
                            >
                                已收 {hiddenCount}
                            </button>
                        )}

                        {/* 单键调色盘弹出待选配色面板 */}
                        <div ref={paletteWrapRef} className="relative">
                            <button
                                type="button"
                                aria-label="切换手账配色"
                                aria-expanded={paletteOpen}
                                title={`手账配色：${activeSwatch.label}`}
                                onClick={() => setPaletteOpen(v => !v)}
                                className="px-2.5 py-1 text-[11px] font-bold flex items-center gap-1.5 rounded-full bg-white/90 active:scale-95 transition-transform"
                                style={{
                                    color: 'var(--lf-ink)',
                                    border: '1px solid var(--lf-rule-strong)',
                                }}
                            >
                                {LifeIcons.palette('var(--lf-crimson)')}
                                <span
                                    aria-hidden
                                    className="w-2.5 h-2.5 rounded-full"
                                    style={{
                                        background: activeSwatch.dot,
                                        boxShadow: 'inset 0 0 0 1px rgba(255,255,255,0.72)',
                                    }}
                                />
                            </button>

                            {paletteOpen && (
                                <div
                                    role="dialog"
                                    aria-label="手账配色选择"
                                    className="absolute right-0 top-full mt-2 w-[236px] rounded-2xl p-2.5 space-y-2 z-50 animate-fade-in"
                                    style={{
                                        background: '#ffffff',
                                        border: '1px solid var(--lf-rule-strong)',
                                        boxShadow: '0 18px 38px -12px rgba(35, 52, 78, 0.24), 0 4px 12px -4px rgba(35, 52, 78, 0.1)',
                                    }}
                                >
                                    <div className="flex items-center justify-between px-1">
                                        <span className="text-[11px] font-bold" style={{ color: 'var(--lf-ink)' }}>
                                            手账底色
                                        </span>
                                        <span className="text-[10px]" style={{ color: 'var(--lf-muted)' }}>
                                            共 {PALETTE_SWATCHES.length} 款
                                        </span>
                                    </div>
                                    <div className="grid grid-cols-2 gap-1.5">
                                        {PALETTE_SWATCHES.map(sw => {
                                            const active = themeId === sw.id;
                                            return (
                                                <button
                                                    key={sw.id}
                                                    type="button"
                                                    aria-pressed={active}
                                                    onClick={() => selectPalette(sw.id)}
                                                    className="flex items-center gap-2 px-2.5 py-1.5 rounded-xl text-left transition-transform active:scale-95"
                                                    style={{
                                                        background: active ? sw.bg : '#f8fafc',
                                                        border: `1px solid ${active ? sw.dot : '#e8eef5'}`,
                                                    }}
                                                >
                                                    <span
                                                        aria-hidden
                                                        className="w-3.5 h-3.5 rounded-full shrink-0"
                                                        style={{
                                                            background: `linear-gradient(135deg, ${sw.bg} 25%, ${sw.dot} 100%)`,
                                                            boxShadow: `inset 0 0 0 1px ${sw.dot}`,
                                                        }}
                                                    />
                                                    <span
                                                        className="text-[11px] font-semibold truncate flex-1"
                                                        style={{ color: '#2b3648' }}
                                                    >
                                                        {sw.label}
                                                    </span>
                                                    {active && (
                                                        <span className="text-[10px] font-bold shrink-0" style={{ color: sw.dot }}>
                                                            ✓
                                                        </span>
                                                    )}
                                                </button>
                                            );
                                        })}
                                    </div>
                                </div>
                            )}
                        </div>

                        <button
                            type="button"
                            disabled={futureDay} title={futureDay ? '当天可记录' : undefined}
                            onClick={() => setBandTrigger(n => n + 1)}
                            className="px-3 py-1 text-[11px] font-bold flex items-center gap-1 lf-btn-primary disabled:opacity-50"
                        >
                            {LifeIcons.watch('currentColor')}
                            <span>手环识图</span>
                        </button>
                    </div>
                </div>
            </header>

            <main
                className="flex-1 overflow-y-auto px-3.5 pt-3 pb-10"
                style={{ paddingBottom: 'calc(var(--safe-bottom, 0px) + 28px)' }}
            >
                <div className="max-w-lg mx-auto">
                    <LifeRecordPanel
                        todoLaunch={todoLaunch}
                        launchModule={launchModule}
                        externalBandTrigger={bandTrigger}
                        onFutureDayChange={setFutureDay}
                        onHiddenCountChange={handleHiddenCountChange}
                        onThemeSync={handleThemeSync}
                    />
                </div>
            </main>
            {toasts.length > 0 && (
                <div style={{ position: "absolute", left: 0, right: 0, bottom: 84, zIndex: 200, display: "flex", flexDirection: "column", alignItems: "center", gap: 8, pointerEvents: "none" }}>
                    {toasts.map(t => (
                        <div key={t.id} style={{ maxWidth: "82%", padding: "8px 14px", borderRadius: 999, fontSize: 12.5, fontWeight: 600, color: "#fff", background: t.type === "error" ? "#c23950" : t.type === "success" ? "#2f9e6b" : "rgba(35,40,52,0.86)", boxShadow: "0 8px 20px rgba(0,0,0,0.18)" }}>
                            {t.message}
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
};

export default LifeRecordApp;

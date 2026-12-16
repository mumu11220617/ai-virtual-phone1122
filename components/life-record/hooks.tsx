"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { getLocalDateKey, msUntilNextLocalDay } from "@/lib/life-record/localDate";

export function useLocalDateKey(_timeZone?: string): string {
    const [dateKey, setDateKey] = useState(() => getLocalDateKey());
    useEffect(() => {
        let midnightTimer: ReturnType<typeof setTimeout> | null = null;
        const refresh = () => {
            setDateKey(previous => {
                const next = getLocalDateKey();
                return previous === next ? previous : next;
            });
            scheduleMidnight();
        };
        const scheduleMidnight = () => {
            if (midnightTimer) clearTimeout(midnightTimer);
            midnightTimer = setTimeout(refresh, msUntilNextLocalDay());
        };
        const onVisibilityChange = () => {
            if (document.visibilityState === "visible") refresh();
        };
        refresh();
        const poll = window.setInterval(refresh, 60_000);
        window.addEventListener("focus", refresh);
        document.addEventListener("visibilitychange", onVisibilityChange);
        return () => {
            if (midnightTimer) clearTimeout(midnightTimer);
            window.clearInterval(poll);
            window.removeEventListener("focus", refresh);
            document.removeEventListener("visibilitychange", onVisibilityChange);
        };
    }, []);
    return dateKey;
}

export function useHorizontalDragScroll<T extends HTMLElement = HTMLDivElement>() {
    const ref = useRef<T | null>(null);
    const stateRef = useRef({ down: false, moved: false, startX: 0, startScrollLeft: 0, suppressClickUntil: 0 });
    useEffect(() => {
        const handleMove = (e: MouseEvent) => {
            const st = stateRef.current;
            const el = ref.current;
            if (!st.down || !el) return;
            const dx = e.clientX - st.startX;
            if (!st.moved && Math.abs(dx) > 5) {
                st.moved = true;
                el.dataset.dragging = "true";
            }
            if (st.moved) {
                e.preventDefault();
                el.scrollLeft = st.startScrollLeft - dx;
            }
        };
        const handleUp = () => {
            const st = stateRef.current;
            const el = ref.current;
            if (!st.down) return;
            st.down = false;
            if (el) delete el.dataset.dragging;
            if (st.moved) {
                st.suppressClickUntil = Date.now() + 120;
                st.moved = false;
            }
        };
        window.addEventListener("mousemove", handleMove, { passive: false });
        window.addEventListener("mouseup", handleUp);
        window.addEventListener("blur", handleUp);
        return () => {
            window.removeEventListener("mousemove", handleMove);
            window.removeEventListener("mouseup", handleUp);
            window.removeEventListener("blur", handleUp);
        };
    }, []);

    const onMouseDown = useCallback((e: React.MouseEvent<T>) => {
        if (e.button !== 0) return;
        const el = ref.current;
        if (!el) return;
        stateRef.current.down = true;
        stateRef.current.moved = false;
        stateRef.current.startX = e.clientX;
        stateRef.current.startScrollLeft = el.scrollLeft;
    }, []);
    const onClickCapture = useCallback((e: React.MouseEvent<T>) => {
        if (Date.now() < stateRef.current.suppressClickUntil) {
            e.preventDefault();
            e.stopPropagation();
            stateRef.current.suppressClickUntil = 0;
        }
    }, []);
    const onDragStart = useCallback((e: React.DragEvent<T>) => e.preventDefault(), []);
    const onWheel = useCallback((e: React.WheelEvent<T>) => {
        const el = ref.current;
        if (!el || el.scrollWidth <= el.clientWidth) return;
        if (Math.abs(e.deltaY) > Math.abs(e.deltaX) && e.deltaY !== 0) el.scrollLeft += e.deltaY;
    }, []);

    return {
        ref,
        dragScrollProps: { ref, onMouseDown, onClickCapture, onDragStart, onWheel },
    };
}

export interface ConfirmRequestOptions {
    title: string;
    message: React.ReactNode;
    confirmText?: string;
    cancelText?: string;
    variant?: "danger" | "warning" | "info";
    confirmDelaySeconds?: number;
}

export function useConfirmDialog(options?: { portal?: boolean; zIndex?: number }) {
    const [pending, setPending] = useState<ConfirmRequestOptions | null>(null);
    const resolverRef = useRef<((confirmed: boolean) => void) | null>(null);

    const settle = useCallback((confirmed: boolean) => {
        const resolve = resolverRef.current;
        resolverRef.current = null;
        setPending(null);
        resolve?.(confirmed);
    }, []);

    const requestConfirm = useCallback((req: ConfirmRequestOptions) => {
        if (resolverRef.current) {
            const prev = resolverRef.current;
            resolverRef.current = null;
            prev(false);
        }
        return new Promise<boolean>(resolve => {
            resolverRef.current = resolve;
            setPending(req);
        });
    }, []);

    useEffect(() => () => {
        const resolve = resolverRef.current;
        resolverRef.current = null;
        resolve?.(false);
    }, []);

    const confirmDialog = pending ? (
        <div
            style={{
                position: "fixed", inset: 0, zIndex: options?.zIndex ?? 10000,
                background: "rgba(0,0,0,0.45)", display: "flex", alignItems: "center",
                justifyContent: "center", padding: 20,
            }}
            onClick={() => settle(false)}
        >
            <div
                style={{
                    width: "100%", maxWidth: 340, background: "#fff", color: "#1f2937",
                    borderRadius: 18, padding: 20, boxShadow: "0 20px 50px rgba(0,0,0,0.25)",
                }}
                onClick={e => e.stopPropagation()}
            >
                <div style={{ fontSize: 16, fontWeight: 700, marginBottom: 8 }}>{pending.title}</div>
                <div style={{ fontSize: 13, lineHeight: 1.6, color: "#64748b", marginBottom: 16 }}>{pending.message}</div>
                <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
                    <button
                        type="button"
                        style={{ padding: "8px 14px", borderRadius: 12, border: "1px solid #e2e8f0", background: "#fff", fontSize: 13, fontWeight: 600, color: "#475569" }}
                        onClick={() => settle(false)}
                    >{pending.cancelText || "取消"}</button>
                    <button
                        type="button"
                        style={{
                            padding: "8px 14px", borderRadius: 12, border: "none", fontSize: 13, fontWeight: 700, color: "#fff",
                            background: pending.variant === "warning" ? "#f97316" : pending.variant === "info" ? "#3b82f6" : "#ef4444",
                        }}
                        onClick={() => settle(true)}
                    >{pending.confirmText || "确认"}</button>
                </div>
            </div>
        </div>
    ) : null;

    return { requestConfirm, confirmDialog };
}

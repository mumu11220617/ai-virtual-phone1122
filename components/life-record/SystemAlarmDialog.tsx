"use client";

import React, { useEffect } from "react";

export interface AlarmTarget { title: string; date?: string; kind: "task" | "anniversary" }

export default function SystemAlarmDialog({ target, onClose, onOpened }: {
    target: AlarmTarget | null;
    onClose: () => void;
    onOpened: () => void;
}) {
    useEffect(() => {
        if (!target) return;
        try {
            if (typeof window !== "undefined" && "Notification" in window) {
                // 仅提示：float 网页/APK 不支持系统闹钟 API，直接关闭
            }
        } catch { /* ignore */ }
        onOpened();
        onClose();
    }, [target, onClose, onOpened]);
    return null;
}

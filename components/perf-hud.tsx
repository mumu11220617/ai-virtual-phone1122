"use client";

// 诊断仪表：?perf=1 打开时在右上角显示帧耗时、长任务，以及
// 「手指 → 下一帧」的输入延迟。只用来定位卡顿来源，不参与任何业务逻辑。

import { useEffect, useState } from "react";

type Stats = {
  avg: number;
  max: number;
  janky: number;
  frames: number;
  longTasks: number;
  longTaskMs: number;
  inputLast: number;
  inputMax: number;
};

export function PerfHud() {
  const [stats, setStats] = useState<Stats | null>(null);
  const [visible, setVisible] = useState(true);

  useEffect(() => {
    let raf = 0;
    let last = performance.now();
    let frames: number[] = [];
    let longTasks = 0;
    let longTaskMs = 0;
    let observer: PerformanceObserver | null = null;

    // 输入延迟：手指移动的时间戳 → 下一帧的时间差
    let pointerAt = -1;
    let inputLast = 0;
    let inputMax = 0;
    const onPointerMove = () => {
      pointerAt = performance.now();
    };
    window.addEventListener("pointermove", onPointerMove, { passive: true, capture: true });

    try {
      observer = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          longTasks += 1;
          longTaskMs += entry.duration;
        }
      });
      observer.observe({ entryTypes: ["longtask"] });
    } catch {
      observer = null;
    }

    const tick = () => {
      const now = performance.now();
      const delta = now - last;
      last = now;
      // 只统计「连续」的帧：切走/休眠回来会产生一个巨大间隔，不算卡顿
      if (delta < 200) frames.push(delta);
      if (pointerAt >= 0) {
        inputLast = now - pointerAt;
        if (inputLast > inputMax) inputMax = inputLast;
        pointerAt = -1;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);

    const timer = window.setInterval(() => {
      if (frames.length === 0) return;
      const sorted = [...frames].sort((a, b) => a - b);
      const avg = frames.reduce((a, b) => a + b, 0) / frames.length;
      setStats({
        avg: Math.round(avg),
        max: Math.round(sorted[sorted.length - 1]),
        janky: frames.filter((d) => d > 32).length,
        frames: frames.length,
        longTasks,
        longTaskMs: Math.round(longTaskMs),
        inputLast: Math.round(inputLast),
        inputMax: Math.round(inputMax),
      });
      frames = [];
      longTasks = 0;
      longTaskMs = 0;
      inputMax = 0;
    }, 1000);

    return () => {
      cancelAnimationFrame(raf);
      window.clearInterval(timer);
      window.removeEventListener("pointermove", onPointerMove, { capture: true } as EventListenerOptions);
      observer?.disconnect();
    };
  }, []);

  if (!visible) {
    return (
      <button
        type="button"
        onClick={() => setVisible(true)}
        style={{ position: "fixed", top: 8, right: 8, zIndex: 99999, fontSize: 10, padding: "2px 6px", borderRadius: 6, background: "rgba(0,0,0,.6)", color: "#fff", border: 0 }}
      >
        perf
      </button>
    );
  }

  return (
    <div
      onClick={() => setVisible(false)}
      style={{
        position: "fixed",
        top: 8,
        right: 8,
        zIndex: 99999,
        fontFamily: "ui-monospace, Menlo, monospace",
        fontSize: 10,
        lineHeight: 1.5,
        padding: "6px 8px",
        borderRadius: 8,
        background: "rgba(0,0,0,.65)",
        color: "#fff",
        pointerEvents: "auto",
      }}
    >
      <div>fps {stats ? Math.round(1000 / stats.avg) : "-"}</div>
      <div>frame {stats ? `${stats.avg}ms` : "-"} / max {stats ? `${stats.max}ms` : "-"}</div>
      <div>jank {stats ? stats.janky : "-"}/{stats ? stats.frames : "-"}</div>
      <div>longtask {stats ? `${stats.longTasks} · ${stats.longTaskMs}ms` : "-"}</div>
      <div>input {stats ? `${stats.inputLast}ms` : "-"} / max {stats ? `${stats.inputMax}ms` : "-"}</div>
      <div style={{ opacity: 0.6 }}>tap to hide</div>
    </div>
  );
}

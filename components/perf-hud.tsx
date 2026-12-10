"use client";

// 一次性性能仪表：?perf=1 打开时在右上角显示实时帧耗时与长任务。
// 只用来定位「滑动卡顿到底卡在哪」，不参与任何业务逻辑。

import { useEffect, useState } from "react";

type Stats = {
  avg: number;
  max: number;
  janky: number;   // 超过 32ms 的帧数
  frames: number;
  longTasks: number;
  longTaskMs: number;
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
      });
      frames = [];
      longTasks = 0;
      longTaskMs = 0;
    }, 1000);

    return () => {
      cancelAnimationFrame(raf);
      window.clearInterval(timer);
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
      <div style={{ opacity: 0.6 }}>tap to hide</div>
    </div>
  );
}

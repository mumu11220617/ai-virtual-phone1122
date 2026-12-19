"use client";

// 桌面上那 25 个应用改成「点了才加载」。
//
// 背景：desktop-shell.tsx 原来把 25 个应用全部静态 import，webpack 把它们打进了
// 同一个 app/page chunk（线上实测那一个文件解析要 4.78MB），手机打开 float 时
// 光下载+解析+执行就要好几秒，进桌面和切页都会卡。
//
// 这里用 next/dynamic + ssr:false 把每个应用切成独立 chunk：首屏只剩桌面本体、
// dock、悬浮控件；点某个应用时才拉它那一包。
//
// 常驻/保活语义不受影响：XiaohongshuApp / DwellingApp / ShoppingApp 仍然由
// desktop-shell 的 *Mounted 标志决定挂不挂，这里只是把「首次加载」推迟了。
//
// loading 返回 null：加载的那一两百毫秒里显示桌面壁纸，不闪白块。

import dynamic from "next/dynamic";

const noPlaceholder = () => null;

// ── 聊天（最大也最常用，桌面空闲时会预取，见 prefetchFrequentDesktopApps）──
export const LazyPhoneChatApp = dynamic(
  () => import("@/components/chat/phone-chat-app").then((m) => m.PhoneChatApp),
  { ssr: false, loading: noPlaceholder }
);

// ── 系统类 ──
export const LazyPhoneSettingsApp = dynamic(
  () => import("@/components/phone-settings-app").then((m) => m.PhoneSettingsApp),
  { ssr: false, loading: noPlaceholder }
);
export const LazyPhoneThemeApp = dynamic(
  () => import("@/components/phone-theme-app").then((m) => m.PhoneThemeApp),
  { ssr: false, loading: noPlaceholder }
);
export const LazyPhoneCharacterApp = dynamic(
  () => import("@/components/phone-character-app").then((m) => m.PhoneCharacterApp),
  { ssr: false, loading: noPlaceholder }
);
export const LazyPhoneResourcesApp = dynamic(
  () => import("@/components/phone-resources-app").then((m) => m.PhoneResourcesApp),
  { ssr: false, loading: noPlaceholder }
);

// ── 内容类 ──
export const LazyDiaryApp = dynamic(
  () => import("@/components/diary/diary-app").then((m) => m.DiaryApp),
  { ssr: false, loading: noPlaceholder }
);
export const LazyStoryApp = dynamic(
  () => import("@/components/story/story-app").then((m) => m.StoryApp),
  { ssr: false, loading: noPlaceholder }
);
export const LazyExtraTheatreApp = dynamic(
  () => import("@/components/extra/extra-theatre-app").then((m) => m.ExtraTheatreApp),
  { ssr: false, loading: noPlaceholder }
);
export const LazyVnApp = dynamic(
  () => import("@/components/vn/vn-app").then((m) => m.VnApp),
  { ssr: false, loading: noPlaceholder }
);
export const LazyReadingApp = dynamic(
  () => import("@/components/reading/reading-app"),
  { ssr: false, loading: noPlaceholder }
);
export const LazyMapApp = dynamic(
  () => import("@/components/map/map-app"),
  { ssr: false, loading: noPlaceholder }
);
export const LazyInterviewMagazineApp = dynamic(
  () => import("@/components/interview/interview-magazine-app"),
  { ssr: false, loading: noPlaceholder }
);
export const LazyMixologyApp = dynamic(
  () => import("@/components/mixology/mixology-app").then((m) => m.MixologyApp),
  { ssr: false, loading: noPlaceholder }
);

// ── 社交 / 生活类 ──
export const LazyXiaohongshuApp = dynamic(
  () => import("@/components/xiaohongshu/xiaohongshu-app").then((m) => m.XiaohongshuApp),
  { ssr: false, loading: noPlaceholder }
);
export const LazyXhsFreeRoamApp = dynamic(
  () => import("@/components/xiaohongshu/xhs-free-roam-app").then((m) => m.XhsFreeRoamApp),
  { ssr: false, loading: noPlaceholder }
);
export const LazyShoppingApp = dynamic(
  () => import("@/components/shopping/shopping-app").then((m) => m.ShoppingApp),
  { ssr: false, loading: noPlaceholder }
);
export const LazyDwellingApp = dynamic(
  () => import("@/components/dwelling/dwelling-app").then((m) => m.DwellingApp),
  { ssr: false, loading: noPlaceholder }
);
export const LazyCheckPhoneApp = dynamic(
  () => import("@/components/checkphone/checkphone-app").then((m) => m.CheckPhoneApp),
  { ssr: false, loading: noPlaceholder }
);
export const LazyRealityBridgeApp = dynamic(
  () => import("@/components/reality-bridge-app").then((m) => m.RealityBridgeApp),
  { ssr: false, loading: noPlaceholder }
);
export const LazyPhoneCalendarApp = dynamic(
  () => import("@/components/calendar-app").then((m) => m.PhoneCalendarApp),
  { ssr: false, loading: noPlaceholder }
);
export const LazyCoCreateApp = dynamic(
  () => import("@/components/cocreate/cocreate-app").then((m) => m.CoCreateApp),
  { ssr: false, loading: noPlaceholder }
);

// ── 娱乐 / 工具类 ──
export const LazyMusicApp = dynamic(
  () => import("@/components/music/music-app"),
  { ssr: false, loading: noPlaceholder }
);
export const LazyGameHubApp = dynamic(
  () => import("@/components/game/game-hub-app").then((m) => m.GameHubApp),
  { ssr: false, loading: noPlaceholder }
);
export const LazyResourceHubApp = dynamic(
  () => import("@/components/resource-hub/resource-hub-app").then((m) => m.ResourceHubApp),
  { ssr: false, loading: noPlaceholder }
);
export const LazyPhoneQaApp = dynamic(
  () => import("@/components/phone-qa-app").then((m) => m.PhoneQaApp),
  { ssr: false, loading: noPlaceholder }
);
export const LazyAppMarketApp = dynamic(
  () => import("@/components/app-market/app-market-app").then((m) => m.AppMarketApp),
  { ssr: false, loading: noPlaceholder }
);
export const LazyWeddingApp = dynamic(
  () => import("@/components/wedding/wedding-app").then((m) => m.WeddingApp),
  { ssr: false, loading: noPlaceholder }
);
export const LazyLifeRecordApp = dynamic(
  () => import("@/components/life-record/life-record-app").then((m) => m.default),
  { ssr: false, loading: noPlaceholder }
);
export const LazyCustomAppRunner = dynamic(
  () => import("@/components/app-market/custom-app-runner").then((m) => m.CustomAppRunner),
  { ssr: false, loading: noPlaceholder }
);

type IdleWindow = Window & {
  requestIdleCallback?: (callback: () => void, options?: { timeout?: number }) => number;
  cancelIdleCallback?: (handle: number) => void;
};

/**
 * 桌面挂载后、等到主线程空闲时，把「最常用的那个」悄悄预取下来。
 * 这样她点聊天还是秒开，不用等第一次下载；同时不占首屏的解析预算。
 * 返回取消函数，方便在 effect cleanup 里撤销。
 */
export function prefetchFrequentDesktopApps(): () => void {
  if (typeof window === "undefined") {
    return () => {};
  }

  const run = () => {
    void import("@/components/chat/phone-chat-app").catch(() => undefined);
  };

  const idleWindow = window as IdleWindow;
  if (typeof idleWindow.requestIdleCallback === "function") {
    const handle = idleWindow.requestIdleCallback(run, { timeout: 2500 });
    return () => idleWindow.cancelIdleCallback?.(handle);
  }

  const handle = window.setTimeout(run, 900);
  return () => window.clearTimeout(handle);
}

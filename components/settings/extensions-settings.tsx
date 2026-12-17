"use client";

import { useEffect, useMemo, useState } from "react";
import { Book, BookOpen, ChevronRight, Globe, Newspaper, Notebook, StickyNote, Sun } from "lucide-react";
import { Input, Select, Textarea, Toggle } from "@/components/ui/form";
import { loadCharacters } from "@/lib/character-storage";
import { loadMcpServers } from "@/lib/tool-storage";
import {
    defaultRealtimeConfig,
    loadRealtimeConfig,
    saveRealtimeConfig,
    type RealtimeConfig,
} from "@/lib/realtime/config";
import {
    HOTNEWS_PLATFORM_LABELS,
    REALTIME_NEWS_PICK_COUNT,
    fetchWeatherFromSource,
    fetchWeatherOrThrow,
    WEATHER_SOURCE_LABELS,
    type FreeWeatherSource,
    type WeatherSource,
} from "@/lib/realtime/realtimeWorldCore";
import { NotionManager, FeishuManager, RealtimeContextManager } from "@/lib/realtime/realtimeContext";
import {
    resolveXhsDeploymentMode,
} from "@/lib/realtime/xhsMcpConfig";
import { XhsMcpClient } from "@/lib/realtime/xhsMcpClient";
import { getProxyWorkerUrl } from "@/lib/realtime/proxyWorker";
import {
    HOLIDAY_COUNTRIES,
    loadHolidayCalendar,
} from "@/lib/realtime/userHolidays";
import { MALAYSIA_HOLIDAY_REGIONS } from "@/lib/realtime/malaysiaHolidayRegions";
import {
    loadUserLocationConfig,
    MAX_PRIVACY_REGIONS,
    type UserLocationConfig,
} from "@/lib/realtime/userLocationPrivacy";
import { getUserLocationPreview, saveUserLocationConfig } from "@/lib/realtime/userLocation";
import { describeDevicePositionError, getCurrentPositionSmart } from "@/lib/realtime/geo";

const HOTNEWS_PLATFORM_OPTIONS: { key: string; label: string }[] = [
    { key: "weibo", label: "微博" }, { key: "zhihu", label: "知乎" }, { key: "baidu", label: "百度" },
    { key: "bilibili", label: "B站" }, { key: "douyin", label: "抖音" }, { key: "jinritoutiao", label: "今日头条" },
    { key: "tieba", label: "贴吧" }, { key: "hupu", label: "虎扑" }, { key: "douban", label: "豆瓣" },
    { key: "tskr", label: "36氪" }, { key: "juejin", label: "掘金" }, { key: "sspai", label: "少数派" },
    { key: "vtex", label: "V2EX" }, { key: "github", label: "GitHub" }, { key: "hackernews", label: "Hacker News" },
    { key: "sina_finance", label: "新浪财经" }, { key: "eastmoney", label: "东方财富" }, { key: "xueqiu", label: "雪球" },
    { key: "cls", label: "财联社" }, { key: "tenxunwang", label: "腾讯网" },
];

const XHS_RISK_TEXT = "使用提示：Lite 通过网页接口连接小红书，平台规则变化时可能出现登录失效或功能暂时不可用。建议先用小号体验，并在发布或互动前确认内容。";
const XHS_COOKIE_GUIDE = [
    "【获取小红书 cookie 教程】",
    "1. 用电脑浏览器(Chrome/Edge)登录实际分配给你的站点：www.xiaohongshu.com 或 www.rednote.com",
    "2. 按 F12 打开开发者工具，切到「Network/网络」标签",
    "3. 刷新页面，点列表最上面那条「explore」(document 类型，发给当前网站的主请求)",
    "4. 右侧切到「Headers/标头」，往下滚到「Request Headers/请求标头」",
    "5. 找到 cookie: 开头那一行(很长一串)",
    "6. 复制它后面整段的值：可把 Request Headers 右边的「Raw」开关打开看纯文本更好选，或在值上右键 Copy value，或选中后 Ctrl+C",
    "7. 确认这串里有 a1= 和 web_session= 两个字段(最关键)，粘到「小红书 Lite」的 cookie 框",
    "Lite 会自动判断这串 Cookie 属于国内小红书还是全球 RedNote；不用自己补 gid、bRequestId 等会随站点变化的字段。",
    "注意：别用 Console 的 document.cookie，拿不到 web_session(httpOnly)。cookie 数天~数周会过期，失效重复制即可。",
].join("\n");

type ExtensionTab = "realtime" | "mcp";
type RealtimePage = "main" | "location" | "holidays" | "weather" | "news" | "notion" | "feishu" | "xhs";
const REALTIME_PAGES: { id: RealtimePage; label: string }[] = [
    { id: "location", label: "定位" },
    { id: "holidays", label: "节假日" },
    { id: "weather", label: "天气" },
    { id: "news", label: "新闻与网页读取" },
    { id: "notion", label: "Notion" },
    { id: "feishu", label: "飞书" },
    { id: "xhs", label: "小红书" },
];

/** 设置主菜单里的「扩展连接」卡片：实时感知 + MCP 页签 */
export function ExtensionsCard({ onOpen }: { onOpen: () => void }) {
    const [tab, setTab] = useState<ExtensionTab>("realtime");
    const [config, setConfig] = useState<RealtimeConfig>(() => loadRealtimeConfig());
    const [mcpStats, setMcpStats] = useState({ total: 0, live: 0, tools: 0 });
    useEffect(() => {
        setConfig(loadRealtimeConfig());
        const list = loadMcpServers();
        const on = list.filter(s => s.enabled && (s.discoveredTools?.length || 0) > 0);
        setMcpStats({
            total: list.length,
            live: on.length,
            tools: on.reduce((n, s) => n + (s.discoveredTools?.length || 0), 0),
        });
    }, []);
    const items = [
        { label: "天气", on: config.weatherEnabled, Icon: Sun },
        { label: "新闻", on: config.newsEnabled, Icon: Newspaper },
        { label: "Notion", on: config.notionEnabled, Icon: StickyNote },
        { label: "飞书", on: !!config.feishuEnabled, Icon: Notebook },
        { label: "小红书", on: !!config.xhsEnabled || !!config.xhsMcpConfig?.enabled, Icon: Book },
    ];
    return (
        <div className="app-card card-featured settings-extensions-card" style={{ flexDirection: "column", alignItems: "stretch", gap: 10 }}>
            <div className="settings-extensions-head" style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <span className="card-icon card-icon-glass" style={{ color: "#7c5cf0" }}>
                    <Globe size={20} strokeWidth={1.7} />
                </span>
                <span className="card-featured-label" style={{ flex: 1 }}>扩展连接</span>
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6 }}>
                <button type="button" className="ui-btn py-1.5 ts-12" data-variant={tab === "realtime" ? undefined : "outline"}
                    style={{ background: tab === "realtime" ? "var(--c-icon-active, #1a9b93)" : "transparent", color: tab === "realtime" ? "#fff" : "var(--c-text)", border: tab === "realtime" ? "none" : "1px solid var(--c-border, rgba(0,0,0,.08))" }}
                    onClick={() => setTab("realtime")}>实时感知</button>
                <button type="button" className="ui-btn py-1.5 ts-12" data-variant={tab === "mcp" ? undefined : "outline"}
                    style={{ background: tab === "mcp" ? "var(--c-icon-active, #1a9b93)" : "transparent", color: tab === "mcp" ? "#fff" : "var(--c-text)", border: tab === "mcp" ? "none" : "1px solid var(--c-border, rgba(0,0,0,.08))" }}
                    onClick={() => setTab("mcp")}>MCP</button>
            </div>
            {tab === "realtime" ? (
                <>
                    <p className="menu-desc" style={{ margin: 0, lineHeight: 1.6 }}>
                        让 AI 角色感知真实世界：天气、新闻热点、当前时间。角色可以根据天气关心你、聊聊最近的热点话题。
                    </p>
                    <div style={{ display: "grid", gridTemplateColumns: "repeat(5, minmax(0, 1fr))", gap: 6, textAlign: "center" }}>
                        {items.map(({ label, on, Icon }) => (
                            <div key={label} style={{
                                padding: "8px 2px", borderRadius: 12, fontSize: 11, fontWeight: 700,
                                background: on ? "color-mix(in srgb, var(--c-icon-active, #1a9b93) 14%, transparent)" : "var(--c-input, rgba(0,0,0,.04))",
                                color: on ? "var(--c-icon-active, #1a9b93)" : "var(--c-icon)",
                            }}>
                                <Icon size={18} strokeWidth={on ? 2.4 : 1.6} style={{ margin: "0 auto 3px" }} />
                                {label}
                            </div>
                        ))}
                    </div>
                    <button type="button" className="ui-btn ui-btn-primary" style={{ width: "100%", padding: "10px 0", fontWeight: 800 }}
                        onClick={onOpen}>配置实时感知</button>
                </>
            ) : (
                <>
                    <p className="menu-desc" style={{ margin: 0, lineHeight: 1.6 }}>
                        连接标准 MCP 服务器，让聊天可以调用资料库、搜索、笔记或智能家居等工具。
                    </p>
                    <p className="menu-desc" style={{ margin: 0, fontSize: 10.5, lineHeight: 1.6, opacity: 0.8 }}>
                        需要自行准备 Streamable HTTP 服务；不配置不会影响记忆或普通聊天。
                    </p>
                    {mcpStats.total > 0 && (
                        <p className="menu-desc" style={{ margin: 0, fontSize: 10.5 }}>
                            已配置 {mcpStats.total} 个服务器 · {mcpStats.live} 个启用中{mcpStats.tools ? ` · 共 ${mcpStats.tools} 个工具` : ""}
                        </p>
                    )}
                    <button type="button" className="ui-btn ui-btn-primary" style={{ width: "100%", padding: "10px 0", fontWeight: 800 }}
                        onClick={onOpen}>MCP 设置</button>
                </>
            )}
        </div>
    );
}

/** 扩展连接设置页：实时感知（天气/新闻/Notion/飞书/小红书/定位/节假日）+ MCP */
export function ExtensionsSettings({ onOpenToolbox, onNotice }: { onOpenToolbox?: () => void; onNotice?: (msg: string) => void }) {
    const [tab, setTab] = useState<ExtensionTab>("realtime");
    const [page, setPage] = useState<RealtimePage>("main");
    const [config, setConfig] = useState<RealtimeConfig>(() => loadRealtimeConfig());
    const [locationConfig, setLocationConfig] = useState<UserLocationConfig>(() => {
        try { return loadUserLocationConfig(); } catch { return { enabled: false, regions: [] }; }
    });
    const [testStatus, setTestStatus] = useState<Record<string, string>>({});
    const [busy, setBusy] = useState(false);
    const [showCookie, setShowCookie] = useState(false);
    const [showGuide, setShowGuide] = useState(false);
    const [previewText, setPreviewText] = useState("");
    const characters = useMemo(() => loadCharacters(), []);
    const mcpServers = useMemo(() => loadMcpServers(), [tab]);

    const patch = (updates: Partial<RealtimeConfig>) => setConfig(prev => ({ ...prev, ...updates }));
    const patchXhs = (updates: Partial<NonNullable<RealtimeConfig["xhsMcpConfig"]>>) =>
        setConfig(prev => ({
            ...prev,
            xhsMcpConfig: { ...defaultRealtimeConfig.xhsMcpConfig!, ...(prev.xhsMcpConfig || {}), ...updates },
        }));

    const persistConfig = (next: RealtimeConfig = config) => {
        saveRealtimeConfig(next);
        onNotice?.("实时感知配置已保存");
    };

    const persistLocation = (next: UserLocationConfig) => {
        try {
            saveUserLocationConfig(next);
            setLocationConfig(next);
            onNotice?.("定位设置已保存");
        } catch (e: any) {
            onNotice?.(e?.message || "定位设置保存失败");
        }
    };

    const setStatus = (key: string, text: string) => setTestStatus(prev => ({ ...prev, [key]: text }));

    const testWeather = async (target: WeatherSource | "preview") => {
        if (!config.weatherCity.trim()) { setStatus(`weather-${target}`, "请先填写天气城市"); return; }
        setStatus(`weather-${target}`, "正在查询…");
        try {
            const weather = target === "preview"
                ? await fetchWeatherOrThrow(config.weatherCity, config.weatherApiKey, (config.weatherFreeSource || "wttr") as FreeWeatherSource)
                : await fetchWeatherFromSource(config.weatherCity, target, config.weatherApiKey);
            const src = WEATHER_SOURCE_LABELS[weather.source!] || weather.source;
            setStatus(`weather-${target}`, `成功：${src} · ${weather.city} ${weather.description} ${weather.temp}°C（体感 ${weather.feelsLike}°C）`);
        } catch (e: any) {
            setStatus(`weather-${target}`, `连接失败：${e?.message || "请稍后重试"}`);
        }
    };

    const testNotion = async () => {
        setStatus("notion", "正在测试…");
        try {
            const r = await NotionManager.testConnection(config.notionApiKey, config.notionDatabaseId);
            setStatus("notion", `${r.success ? "成功" : "失败"}：${r.message}`);
        } catch (e: any) { setStatus("notion", `失败：${e?.message || "请求异常"}`); }
    };

    const testFeishu = async () => {
        setStatus("feishu", "正在测试…");
        try {
            const r = await FeishuManager.testConnection(config.feishuAppId || "", config.feishuAppSecret || "", config.feishuBaseId || "", config.feishuTableId || "");
            setStatus("feishu", `${r.success ? "成功" : "失败"}：${r.message}`);
        } catch (e: any) { setStatus("feishu", `失败：${e?.message || "请求异常"}`); }
    };

    const testXhs = async () => {
        setStatus("xhs", "正在测试…");
        const xhs = config.xhsMcpConfig || defaultRealtimeConfig.xhsMcpConfig!;
        const mode = resolveXhsDeploymentMode(xhs, `${getProxyWorkerUrl()}/api`);
        const serverUrl = mode === "lite" ? `${getProxyWorkerUrl()}/api` : (xhs.serverUrl || "");
        if (!serverUrl) { setStatus("xhs", "失败：请先填写服务器 URL"); return; }
        try {
            const r = await XhsMcpClient.testConnection(serverUrl, mode === "lite" ? xhs.cookie : undefined);
            if (r.connected) {
                setStatus("xhs", `成功：${r.nickname ? `已连接 ${r.nickname}` : "已连接"}${r.platform ? `（${r.platform === "rednote" ? "RedNote" : "小红书"}）` : ""}${r.tools?.length ? ` · ${r.tools.length} 个工具` : ""}`);
                patchXhs({
                    loggedInNickname: r.nickname || xhs.loggedInNickname,
                    loggedInUserId: r.userId || xhs.loggedInUserId,
                    platform: r.platform || xhs.platform,
                    userXsecToken: r.xsecToken || xhs.userXsecToken,
                });
            } else {
                setStatus("xhs", `失败：${r.error || "连接失败"}`);
            }
        } catch (e: any) { setStatus("xhs", `失败：${e?.message || "请求异常"}`); }
    };

    const testNews = async () => {
        setStatus("news", "正在拉取热榜…");
        try {
            const list = await RealtimeContextManager.fetchHotNews(config.newsPlatforms);
            setStatus("news", list.length > 0
                ? `成功：拉取到 ${list.length} 条热点（每轮随机取 ${REALTIME_NEWS_PICK_COUNT} 条注入）`
                : "失败：中文热榜没拉到，聊天时会回落到 Brave / Hacker News");
        } catch (e: any) { setStatus("news", `失败：${e?.message || "请求异常"}`); }
    };

    const addCurrentRegion = async () => {
        if (busy) return;
        setBusy(true);
        try {
            const fix = await getCurrentPositionSmart({ quiet: true, retry: true });
            if (!Number.isFinite(fix.accuracy) || fix.accuracy > 1000) {
                onNotice?.("当前位置精度不足，请到窗边重试或手动填写");
                return;
            }
            setLocationConfig(prev => ({
                ...prev,
                regions: [...prev.regions, {
                    id: `region_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                    name: prev.regions.length ? "隐藏地点" : "家",
                    latitude: fix.latitude, longitude: fix.longitude, radiusKm: 3,
                }],
            }));
        } catch (e) {
            onNotice?.(describeDevicePositionError(e));
        } finally { setBusy(false); }
    };

    const previewLocation = async () => {
        setBusy(true);
        setPreviewText("");
        try {
            saveUserLocationConfig(locationConfig);
            const r = await getUserLocationPreview();
            setPreviewText(r.context || r.failureHint || "真实定位已关闭，或本次未取得位置。");
        } catch { setPreviewText("本次未取得位置，请稍后重试。"); }
        finally { setBusy(false); }
    };

    const statusBox = (key: string) => testStatus[key] ? (
        <div className="menu-desc" role="status" style={{
            padding: "8px 10px", borderRadius: 12, fontSize: 11.5, lineHeight: 1.6, whiteSpace: "pre-wrap",
            background: testStatus[key].startsWith("成功") ? "rgba(22,163,74,.12)" : testStatus[key].startsWith("失败") || testStatus[key].includes("失败") ? "rgba(220,38,38,.12)" : "var(--c-input, rgba(0,0,0,.04))",
            color: testStatus[key].startsWith("成功") ? "#15803d" : testStatus[key].startsWith("失败") || testStatus[key].includes("失败") ? "#dc2626" : "var(--c-text)",
        }}>{testStatus[key]}</div>
    ) : null;

    const sectionCard = (title: string, enabled: boolean, onToggle: (v: boolean) => void, children?: React.ReactNode) => (
        <div className="ui-group-card" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
                <span className="menu-label" style={{ fontWeight: 800 }}>{title}</span>
                <Toggle checked={enabled} onChange={onToggle} />
            </div>
            {enabled ? children : null}
        </div>
    );

    const pagesNav = (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
            {REALTIME_PAGES.map(item => (
                <button key={item.id} type="button" onClick={() => setPage(item.id)}
                    className="ui-btn py-1.5 px-3 ts-12"
                    style={{
                        borderRadius: 999,
                        background: page === item.id ? "var(--c-icon-active, #1a9b93)" : "var(--c-input, rgba(0,0,0,.04))",
                        color: page === item.id ? "#fff" : "var(--c-text)",
                    }}>{item.label}</button>
            ))}
        </div>
    );

    const xhsCfg = config.xhsMcpConfig || defaultRealtimeConfig.xhsMcpConfig!;
    const xhsMode = resolveXhsDeploymentMode(xhsCfg, `${getProxyWorkerUrl()}/api`);
    const canSeeSelected = locationConfig.characterIds;

    return (
        <div className="settings-extensions-page" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            <div className="quick-action-tabs" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6, padding: 4 }}>
                {(["realtime", "mcp"] as const).map(t => (
                    <button key={t} type="button" onClick={() => { setTab(t); setPage("main"); }}
                        className="ui-btn py-2 ts-13"
                        data-active={tab === t}
                        style={{
                            fontWeight: 800,
                            background: tab === t ? "var(--c-icon-active, #1a9b93)" : "transparent",
                            color: tab === t ? "#fff" : "var(--c-text)",
                        }}>{t === "realtime" ? "实时感知" : "MCP"}</button>
                ))}
            </div>

            {tab === "mcp" ? (
                <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                    <p className="menu-desc" style={{ lineHeight: 1.7 }}>
                        连接标准 MCP 服务器，让聊天可以调用资料库、搜索、笔记或智能家居等工具。需要自行准备 Streamable HTTP 服务；不配置不会影响内置 Sully、记忆或普通聊天。
                    </p>
                    <p className="menu-desc" style={{ fontSize: 11, lineHeight: 1.7, borderLeft: "2px solid var(--c-border, rgba(0,0,0,.08))", paddingLeft: 8 }}>
                        MCP（Model Context Protocol）是一套开放协议。接上资料库、联网搜索、笔记或智能家居后，角色可以在聊天中调用它们。MCP 配置不会覆盖角色设定、关系或记忆。
                    </p>
                    {mcpServers.length > 0 ? (
                        <div className="menu-group" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                            {mcpServers.map(s => (
                                <div key={s.id} className="ui-group-card" style={{ display: "flex", alignItems: "center", gap: 10 }}>
                                    <div style={{ flex: 1, minWidth: 0 }}>
                                        <div className="menu-label">{s.name}</div>
                                        <div className="menu-desc" style={{ marginTop: 2 }}>
                                            {s.description || (s.discoveredTools?.length ? `${s.discoveredTools.length} 个工具` : s.url || "未配置")}
                                        </div>
                                    </div>
                                    <span className="ts-11" style={{ color: s.enabled ? "#15803d" : "var(--c-icon)" }}>{s.enabled ? "已启用" : "未启用"}</span>
                                </div>
                            ))}
                        </div>
                    ) : (
                        <div className="menu-desc">暂无 MCP 服务器</div>
                    )}
                    <button type="button" className="ui-btn ui-btn-primary" style={{ padding: "10px 0", fontWeight: 800 }}
                        onClick={() => onOpenToolbox?.()}>管理服务器</button>
                    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                        <span className="menu-label" style={{ fontSize: 12 }}>MCP 是什么？</span>
                        <p className="menu-desc" style={{ lineHeight: 1.7 }}>
                            ☁️ 用现成的云端 MCP 服务：对方给你一个公网 https 地址（可能还有 Token），直接填进配置即可。<br />
                            🖥️ 跑在自己电脑上：浏览器直接填 http://localhost:端口，想在手机上也能用再配内网穿透。<br />
                            🚀 自己部署到云上：VPS / Cloudflare / Zeabur 等，任何设备随时可用。
                        </p>
                    </div>
                </div>
            ) : page === "main" ? (
                <>
                    <p className="menu-desc" style={{ lineHeight: 1.7 }}>
                        让 AI 角色感知真实世界：天气、新闻热点、当前时间。角色可以根据天气关心你、聊聊最近的热点话题。
                    </p>
                    <div style={{ display: "grid", gridTemplateColumns: "repeat(5, minmax(0, 1fr))", gap: 8, textAlign: "center" }}>
                        {[
                            { label: "天气", on: config.weatherEnabled, Icon: Sun, page: "weather" as RealtimePage },
                            { label: "新闻", on: config.newsEnabled, Icon: Newspaper, page: "news" as RealtimePage },
                            { label: "Notion", on: config.notionEnabled, Icon: StickyNote, page: "notion" as RealtimePage },
                            { label: "飞书", on: !!config.feishuEnabled, Icon: Notebook, page: "feishu" as RealtimePage },
                            { label: "小红书", on: !!config.xhsEnabled || !!xhsCfg.enabled, Icon: Book, page: "xhs" as RealtimePage },
                        ].map(({ label, on, Icon, page: target }) => (
                            <button key={label} type="button" onClick={() => setPage(target)} style={{
                                padding: "12px 2px", borderRadius: 14, fontSize: 11.5, fontWeight: 700, border: "none",
                                background: on ? "color-mix(in srgb, var(--c-icon-active, #1a9b93) 14%, transparent)" : "var(--c-input, rgba(0,0,0,.04))",
                                color: on ? "var(--c-icon-active, #1a9b93)" : "var(--c-icon)",
                            }}>
                                <Icon size={20} strokeWidth={on ? 2.4 : 1.6} style={{ margin: "0 auto 4px" }} />
                                {label}
                            </button>
                        ))}
                    </div>
                    {pagesNav}
                    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                        <button type="button" className="ui-btn ui-btn-outline" style={{ padding: "10px 0", fontWeight: 700 }} onClick={() => setPage("location")}>
                            定位与隐藏地点 <ChevronRight size={14} />
                        </button>
                        <button type="button" className="ui-btn ui-btn-outline" style={{ padding: "10px 0", fontWeight: 700 }} onClick={() => setPage("holidays")}>
                            节假日 <ChevronRight size={14} />
                        </button>
                    </div>
                    <button type="button" className="ui-btn ui-btn-primary" style={{ padding: "11px 0", fontWeight: 800 }}
                        onClick={() => persistConfig()}>保存配置</button>
                    <button type="button" className="ui-btn ui-btn-outline" style={{ padding: "9px 0", fontWeight: 700 }}
                        onClick={() => { RealtimeContextManager.clearCache(); onNotice?.("已清除天气/新闻缓存"); }}>清除缓存</button>
                </>
            ) : (
                <>
                    <button type="button" className="ui-link-btn" style={{ alignSelf: "flex-start" }} onClick={() => setPage("main")}>
                        ‹ 返回实时感知
                    </button>
                    {pagesNav}

                    {page === "location" && (
                        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                            {sectionCard("真实定位", locationConfig.enabled, v => setLocationConfig(prev => ({ ...prev, enabled: v })), (
                                <>
                                    <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                                        <label className="menu-desc">定位方式</label>
                                        <Select value={locationConfig.provider || "basic"}
                                            onChange={e => setLocationConfig(prev => ({ ...prev, provider: e.target.value as UserLocationConfig["provider"] }))}>
                                            <option value="basic">免费 · 全球大概地区，不用填 Key</option>
                                            <option value="amap">高德 · 街道和附近地点，需要填 Key</option>
                                            <option value="geoapify">全球 · 街道地址，Geoapify 免费 Key</option>
                                        </Select>
                                    </div>
                                    {locationConfig.provider === "amap" && (
                                        <Input type="password" placeholder="高德 Web服务 Key" value={locationConfig.amapKey || ""}
                                            onChange={e => setLocationConfig(prev => ({ ...prev, amapKey: e.target.value }))} />
                                    )}
                                    {locationConfig.provider === "geoapify" && (
                                        <Input type="password" placeholder="Geoapify API Key" value={locationConfig.geoapifyKey || ""}
                                            onChange={e => setLocationConfig(prev => ({ ...prev, geoapifyKey: e.target.value }))} />
                                    )}
                                    <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                                        <label className="menu-desc">地址缓存时间</label>
                                        <Select value={String(locationConfig.cacheMinutes ?? 10)}
                                            onChange={e => setLocationConfig(prev => ({ ...prev, cacheMinutes: Number(e.target.value) }))}>
                                            {[[0, "关闭"], [10, "10 分钟"], [30, "30 分钟"], [180, "3 小时"], [360, "6 小时"], [720, "12 小时"]].map(([m, label]) => (
                                                <option key={m} value={m}>{label}</option>
                                            ))}
                                        </Select>
                                    </div>
                                    <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                                        <label className="menu-desc">角色能看到什么（点击切换单个角色）</label>
                                        <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                                            {characters.map(c => {
                                                const visible = canSeeSelected === undefined || canSeeSelected.includes(c.id);
                                                return (
                                                    <button key={c.id} type="button" className="ui-btn ts-12 px-2 py-1"
                                                        style={{ borderRadius: 999, background: visible ? "var(--c-icon-active, #1a9b93)" : "var(--c-input, rgba(0,0,0,.04))", color: visible ? "#fff" : "var(--c-text)" }}
                                                        onClick={() => {
                                                            const base = canSeeSelected === undefined ? characters.map(x => x.id) : canSeeSelected;
                                                            const next = visible ? base.filter(id => id !== c.id) : [...base, c.id];
                                                            setLocationConfig(prev => ({ ...prev, characterIds: next }));
                                                        }}>{c.name}</button>
                                                );
                                            })}
                                        </div>
                                    </div>
                                    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                                        <label className="menu-desc">隐藏地点 · {locationConfig.regions.length}/{MAX_PRIVACY_REGIONS}</label>
                                        {locationConfig.regions.map((region, idx) => (
                                            <div key={region.id} className="ui-group-card" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                                                <Input value={region.name} maxLength={30} placeholder="叫它什么（家 / 公司）"
                                                    onChange={e => setLocationConfig(prev => ({
                                                        ...prev, regions: prev.regions.map(r => r.id === region.id ? { ...r, name: e.target.value } : r),
                                                    }))} />
                                                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                                                    <span className="menu-desc">隐藏几公里</span>
                                                    <Input type="number" min={0.1} max={100} step={0.1} value={Number.isFinite(region.radiusKm) ? region.radiusKm : ""}
                                                        onChange={e => setLocationConfig(prev => ({
                                                            ...prev, regions: prev.regions.map(r => r.id === region.id ? { ...r, radiusKm: e.target.valueAsNumber } : r),
                                                        }))} />
                                                    <button type="button" className="ui-link-btn" onClick={() => setLocationConfig(prev => ({
                                                        ...prev, regions: prev.regions.filter(r => r.id !== region.id),
                                                    }))}>删除</button>
                                                </div>
                                            </div>
                                        ))}
                                        <div style={{ display: "flex", gap: 8 }}>
                                            <button type="button" className="ui-btn ui-btn-outline flex-1 py-2 ts-12" disabled={busy || locationConfig.regions.length >= MAX_PRIVACY_REGIONS}
                                                onClick={() => void addCurrentRegion()}>把当前位置设为隐藏地点</button>
                                            <button type="button" className="ui-btn ui-btn-outline py-2 ts-12"
                                                disabled={locationConfig.regions.length >= MAX_PRIVACY_REGIONS}
                                                onClick={() => setLocationConfig(prev => ({
                                                    ...prev,
                                                    regions: [...prev.regions, { id: `region_${Date.now()}`, name: "隐藏地点", latitude: NaN, longitude: NaN, radiusKm: 3 }],
                                                }))}>手动填写</button>
                                        </div>
                                        <button type="button" className="ui-btn ui-btn-outline py-2 ts-12" disabled={busy || !locationConfig.enabled}
                                            onClick={() => void previewLocation()}>{busy ? "正在定位…" : "定位并预览"}</button>
                                        {previewText && <div className="menu-desc" role="status" style={{ whiteSpace: "pre-wrap", lineHeight: 1.6 }}>{previewText}</div>}
                                    </div>
                                    <button type="button" className="ui-btn ui-btn-primary py-2.5 ts-13" style={{ fontWeight: 800 }}
                                        onClick={() => persistLocation(locationConfig)}>保存并返回</button>
                                </>
                            ))}
                        </div>
                    )}

                    {page === "holidays" && (
                        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                            {sectionCard("用户当地公共节假日", !!config.userHolidays?.enabled, v => patch({
                                userHolidays: { countryCode: config.userHolidays?.countryCode || "CN", ...(config.userHolidays || {}), enabled: v },
                            }), (
                                <>
                                    <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                                        <label className="menu-desc">所在国家/地区</label>
                                        <Select value={config.userHolidays?.countryCode || "CN"}
                                            onChange={e => patch({
                                                userHolidays: { ...(config.userHolidays || { enabled: true }), countryCode: e.target.value, subdivisionCode: e.target.value === "MY" ? config.userHolidays?.subdivisionCode : undefined },
                                            })}>
                                            {HOLIDAY_COUNTRIES.map((c: any) => (
                                                <option key={c.countryCode} value={c.countryCode}>{c.name || c.countryCode}</option>
                                            ))}
                                        </Select>
                                    </div>
                                    {config.userHolidays?.countryCode === "MY" && (
                                        <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                                            <label className="menu-desc">州属（可选）</label>
                                            <Select value={config.userHolidays?.subdivisionCode || ""}
                                                onChange={e => patch({ userHolidays: { ...(config.userHolidays || { enabled: true, countryCode: "MY" }), subdivisionCode: e.target.value || undefined } })}>
                                                <option value="">全部</option>
                                                {MALAYSIA_HOLIDAY_REGIONS.map(r => (
                                                    <option key={r.code} value={r.code}>{r.name}</option>
                                                ))}
                                            </Select>
                                        </div>
                                    )}
                                    <button type="button" className="ui-btn ui-btn-outline py-2 ts-12" onClick={async () => {
                                        const country = config.userHolidays?.countryCode || "CN";
                                        const year = new Date().getFullYear();
                                        const cal = await loadHolidayCalendar(country, year);
                                        onNotice?.(cal ? `已加载 ${country} ${year} 年节假日（${cal.days.length} 天）` : "节假日暂未取到，请稍后重试");
                                    }}>预加载今年节假日</button>
                                    <p className="menu-desc" style={{ lineHeight: 1.6 }}>
                                        开启后，角色会知道今天是不是节假日/调休补班日；日期按设备时区。
                                    </p>
                                </>
                            ))}
                            <button type="button" className="ui-btn ui-btn-primary py-2.5 ts-13" style={{ fontWeight: 800 }} onClick={() => persistConfig()}>保存配置</button>
                        </div>
                    )}

                    {page === "weather" && (
                        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                            {sectionCard("天气感知", config.weatherEnabled, v => patch({ weatherEnabled: v }), (
                                <>
                                    <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                                        <label className="menu-desc">OpenWeatherMap API Key（可选，留空走免费源）</label>
                                        <Input value={config.weatherApiKey} onChange={e => patch({ weatherApiKey: e.target.value })} placeholder="留空可选免费源 1 / 2，无需注册" />
                                    </div>
                                    <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                                        <label className="menu-desc">默认天气城市</label>
                                        <Input value={config.weatherCity} onChange={e => patch({ weatherCity: e.target.value })} placeholder="北京 / Beijing / Shanghai" />
                                    </div>
                                    {!config.weatherApiKey?.trim() && (
                                        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                                            <label className="menu-desc">首选免费天气源</label>
                                            {(["open-meteo", "wttr"] as const).map((src, i) => (
                                                <div key={src} style={{ display: "flex", alignItems: "center", gap: 8 }}>
                                                    <button type="button" className="ui-btn ui-btn-outline flex-1 py-2 ts-12" data-active={config.weatherFreeSource === src}
                                                        onClick={() => patch({ weatherFreeSource: src })}>
                                                        {config.weatherFreeSource === src ? "● " : "○ "}免费源 {i + 1} · {src === "wttr" ? "wttr.in（默认）" : "Open-Meteo"}
                                                    </button>
                                                    <button type="button" className="ui-btn ui-btn-outline py-2 ts-11 px-2" onClick={() => void testWeather(src)}>测试</button>
                                                </div>
                                            ))}
                                        </div>
                                    )}
                                    {config.weatherApiKey?.trim() && (
                                        <button type="button" className="ui-btn ui-btn-outline py-2 ts-12" onClick={() => void testWeather("owm")}>测试 OpenWeatherMap</button>
                                    )}
                                    <button type="button" className="ui-btn ui-btn-outline py-2 ts-12" onClick={() => void testWeather("preview")}>预览天气（自动切换）</button>
                                    {["weather-owm", "weather-open-meteo", "weather-wttr", "weather-preview"].map(statusBox)}
                                    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                                        <label className="menu-desc">角色专属天气城市（留空继承默认城市）</label>
                                        {characters.map(c => (
                                            <div key={c.id} style={{ display: "flex", alignItems: "center", gap: 8 }}>
                                                <span className="menu-desc" style={{ width: 80, flex: "0 0 auto" }}>{c.name}</span>
                                                <Input value={config.weatherCities?.[c.id] || ""} placeholder={config.weatherCity || "按默认"}
                                                    onChange={e => {
                                                        const next = { ...(config.weatherCities || {}) };
                                                        if (e.target.value.trim()) next[c.id] = e.target.value; else delete next[c.id];
                                                        patch({ weatherCities: next });
                                                    }} />
                                            </div>
                                        ))}
                                    </div>
                                </>
                            ))}
                            <button type="button" className="ui-btn ui-btn-primary py-2.5 ts-13" style={{ fontWeight: 800 }} onClick={() => persistConfig()}>保存配置</button>
                        </div>
                    )}

                    {page === "news" && (
                        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                            {sectionCard("新闻热点", config.newsEnabled, v => patch({ newsEnabled: v }), (
                                <>
                                    <p className="menu-desc" style={{ lineHeight: 1.6 }}>
                                        默认主源：中文多平台热榜（免鉴权，聊天时角色会自动捕捉热点）。选择要关注的平台：
                                    </p>
                                    <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                                        {HOTNEWS_PLATFORM_OPTIONS.map(p => {
                                            const active = (config.newsPlatforms || defaultRealtimeConfig.newsPlatforms || []).includes(p.key);
                                            return (
                                                <button key={p.key} type="button" className="ui-btn ts-11 px-2.5 py-1"
                                                    style={{
                                                        borderRadius: 999,
                                                        background: active ? "var(--c-icon-active, #1a9b93)" : "var(--c-input, rgba(0,0,0,.04))",
                                                        color: active ? "#fff" : "var(--c-text)",
                                                    }}
                                                    onClick={() => {
                                                        const cur = config.newsPlatforms || defaultRealtimeConfig.newsPlatforms || [];
                                                        patch({ newsPlatforms: cur.includes(p.key) ? cur.filter(k => k !== p.key) : [...cur, p.key] });
                                                    }}>{p.label}</button>
                                            );
                                        })}
                                    </div>
                                    {(config.newsPlatforms || defaultRealtimeConfig.newsPlatforms || []).length === 0 && (
                                        <p className="menu-desc" style={{ color: "#dc2626" }}>未选任何平台时会回落到 Brave / Hacker News。</p>
                                    )}
                                    <button type="button" className="ui-btn ui-btn-outline py-2 ts-12" onClick={() => void testNews()}>测试拉取热榜</button>
                                    {statusBox("news")}
                                    <details>
                                        <summary className="menu-desc" style={{ cursor: "pointer" }}>Brave Search（回落源 · 不建议配置）</summary>
                                        <div style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 8 }}>
                                            <p className="menu-desc" style={{ lineHeight: 1.6 }}>
                                                上面的中文热榜在国内场景更好用，基本不需要配这个。它只是热榜彻底拉不到时的英文回落。
                                            </p>
                                            <Input type="password" value={config.newsApiKey || ""} onChange={e => patch({ newsApiKey: e.target.value })} placeholder="（不建议）brave.com/search/api" />
                                        </div>
                                    </details>
                                </>
                            ))}
                            <button type="button" className="ui-btn ui-btn-primary py-2.5 ts-13" style={{ fontWeight: 800 }} onClick={() => persistConfig()}>保存配置</button>
                        </div>
                    )}

                    {page === "notion" && (
                        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                            {sectionCard("Notion 日记", config.notionEnabled, v => patch({ notionEnabled: v }), (
                                <>
                                    <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                                        <label className="menu-desc">Notion Integration Token</label>
                                        <Input type="password" value={config.notionApiKey} onChange={e => patch({ notionApiKey: e.target.value })} placeholder="ntn_... 或 secret_..." />
                                    </div>
                                    <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                                        <label className="menu-desc">Database ID</label>
                                        <Input value={config.notionDatabaseId} onChange={e => patch({ notionDatabaseId: e.target.value })} placeholder="从数据库 URL 复制" />
                                    </div>
                                    <button type="button" className="ui-btn ui-btn-outline py-2 ts-12" onClick={() => void testNotion()}>测试 Notion 连接</button>
                                    {statusBox("notion")}
                                    <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                                        <label className="menu-desc">笔记数据库 ID（可选）</label>
                                        <Input value={config.notionNotesDatabaseId || ""} onChange={e => patch({ notionNotesDatabaseId: e.target.value })} placeholder="用户日常笔记的数据库 ID" />
                                        <p className="menu-desc" style={{ lineHeight: 1.6 }}>填写后角色可以偶尔看到你的笔记标题，温馨地提起你写的内容。留空则不启用。</p>
                                    </div>
                                    <ol className="menu-desc" style={{ lineHeight: 1.7, paddingLeft: 16 }}>
                                        <li>在 Notion 开发者创建 Integration（ntn_ / secret_ 开头都能用）</li>
                                        <li>创建一个日记数据库，添加「Name」(标题) 和「Date」(日期) 属性</li>
                                        <li>在数据库右上角菜单 Connect 你的 Integration</li>
                                        <li>Token 保存在本机配置中；请求会由网络 Worker 转发，不主动留存日记内容</li>
                                    </ol>
                                </>
                            ))}
                            <button type="button" className="ui-btn ui-btn-primary py-2.5 ts-13" style={{ fontWeight: 800 }} onClick={() => persistConfig()}>保存配置</button>
                        </div>
                    )}

                    {page === "feishu" && (
                        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                            {sectionCard("飞书日记（中国区）", !!config.feishuEnabled, v => patch({ feishuEnabled: v }), (
                                <>
                                    <p className="menu-desc" style={{ lineHeight: 1.6 }}>Notion 的中国区替代方案，无需翻墙。使用飞书多维表格存储日记。</p>
                                    <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                                        <label className="menu-desc">飞书 App ID</label>
                                        <Input value={config.feishuAppId || ""} onChange={e => patch({ feishuAppId: e.target.value })} placeholder="cli_xxxxxxxx" />
                                    </div>
                                    <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                                        <label className="menu-desc">飞书 App Secret</label>
                                        <Input type="password" value={config.feishuAppSecret || ""} onChange={e => patch({ feishuAppSecret: e.target.value })} placeholder="xxxxxxxxxxxxxxxx" />
                                    </div>
                                    <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                                        <label className="menu-desc">多维表格 App Token</label>
                                        <Input value={config.feishuBaseId || ""} onChange={e => patch({ feishuBaseId: e.target.value })} placeholder="从多维表格 URL 中获取" />
                                    </div>
                                    <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                                        <label className="menu-desc">数据表 Table ID</label>
                                        <Input value={config.feishuTableId || ""} onChange={e => patch({ feishuTableId: e.target.value })} placeholder="tblxxxxxxxx" />
                                    </div>
                                    <button type="button" className="ui-btn ui-btn-outline py-2 ts-12" onClick={() => void testFeishu()}>测试读取连接</button>
                                    {statusBox("feishu")}
                                    <p className="menu-desc" style={{ lineHeight: 1.6 }}>
                                        测试不会新增记录，只验证凭据、读取权限和 Table ID。读取成功但写入提示 Forbidden，说明还缺新增记录权限。
                                    </p>
                                </>
                            ))}
                            <button type="button" className="ui-btn ui-btn-primary py-2.5 ts-13" style={{ fontWeight: 800 }} onClick={() => persistConfig()}>保存配置</button>
                        </div>
                    )}

                    {page === "xhs" && (
                        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                            {sectionCard("小红书感知", !!config.xhsEnabled || !!xhsCfg.enabled, v => {
                                patch({ xhsEnabled: v });
                                patchXhs({ enabled: v });
                            }, (
                                <>
                                    <p className="menu-desc" style={{ lineHeight: 1.6 }}>
                                        免电脑、免扫码：粘贴一次小红书 / RedNote cookie，即可搜索、浏览、看详情及互动；国内小红书还支持发帖(带图)。地址已内置，无需填写。
                                    </p>
                                    <p className="menu-desc" style={{ lineHeight: 1.6, color: "#b45309" }}>{XHS_RISK_TEXT}</p>
                                    <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                                        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                                            <label className="menu-desc">小红书 Cookie</label>
                                            {xhsCfg.cookie?.trim() && (
                                                <button type="button" className="ui-link-btn ts-11" onClick={() => setShowCookie(v => !v)}>
                                                    {showCookie ? "隐藏" : "显示 / 编辑"}
                                                </button>
                                            )}
                                        </div>
                                        {xhsCfg.cookie?.trim() && !showCookie ? (
                                            <div className="ui-group-card" style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                                                <span className="menu-desc">已填写（{xhsCfg.cookie.trim().length} 字符，已隐藏防截屏泄露）</span>
                                            </div>
                                        ) : (
                                            <Textarea rows={2} value={xhsCfg.cookie || ""}
                                                onFocus={() => setShowCookie(true)}
                                                onChange={e => patchXhs({ cookie: e.target.value, platform: undefined })}
                                                placeholder="a1=...; web_session=...;（从浏览器登录后复制完整 cookie）" />
                                        )}
                                    </div>
                                    <button type="button" className="ui-btn ui-btn-outline py-2 ts-12" onClick={() => void testXhs()}>测试连接</button>
                                    {statusBox("xhs")}
                                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                                        <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                                            <label className="menu-desc">小红书昵称</label>
                                            <Input value={xhsCfg.loggedInNickname || ""} onChange={e => patchXhs({ loggedInNickname: e.target.value })} placeholder="测试连接后自动获取" />
                                        </div>
                                        <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                                            <label className="menu-desc">用户 ID</label>
                                            <Input value={xhsCfg.loggedInUserId || ""} onChange={e => patchXhs({ loggedInUserId: e.target.value })} placeholder="自动获取" />
                                        </div>
                                    </div>
                                    <button type="button" className="ui-link-btn" style={{ alignSelf: "flex-start" }} onClick={() => setShowGuide(v => !v)}>
                                        📖 点击获取 cookie 教程 {showGuide ? "▲" : "▼"}
                                    </button>
                                    {showGuide && (
                                        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                                            <pre className="menu-desc" style={{ whiteSpace: "pre-wrap", lineHeight: 1.6, fontFamily: "inherit" }}>{XHS_COOKIE_GUIDE}</pre>
                                            <button type="button" className="ui-btn ui-btn-outline py-1.5 ts-11" onClick={async () => {
                                                try { await navigator.clipboard.writeText(XHS_COOKIE_GUIDE); onNotice?.("教程已复制"); } catch { onNotice?.("复制失败，请长按手动选择"); }
                                            }}>复制教程</button>
                                        </div>
                                    )}
                                    <p className="menu-desc" style={{ lineHeight: 1.6 }}>
                                        使用说明：Cookie 保存在本机配置中；使用 Lite 时会随请求发送到网络 Worker，用于登录校验和接口签名，当前开源 Worker 不主动留存。建议使用小号，并在退出账号或 Cookie 失效后及时更新。
                                    </p>
                                    <div className="ui-group-card" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                                        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                                            <span className="menu-label">旧版本地接入 · MCP / Skills</span>
                                            <Toggle checked={xhsMode === "local" && !!xhsCfg.enabled} onChange={v => {
                                                if (v) { patch({ xhsEnabled: true }); patchXhs({ enabled: true, mode: "local", serverUrl: xhsCfg.mode === "local" ? xhsCfg.serverUrl : "http://localhost:18060/mcp" }); }
                                                else { patch({ xhsEnabled: false }); patchXhs({ enabled: false }); }
                                            }} />
                                        </div>
                                        {xhsMode === "local" && xhsCfg.enabled && (
                                            <>
                                                <Input value={xhsCfg.serverUrl} onChange={e => patchXhs({ serverUrl: e.target.value, mode: "local" })} placeholder="http://localhost:18060/mcp" />
                                                <button type="button" className="ui-btn ui-btn-outline py-2 ts-12" onClick={() => void testXhs()}>测试连接</button>
                                                <p className="menu-desc" style={{ lineHeight: 1.6 }}>
                                                    <b>MCP 模式：</b>URL 填 http://localhost:18060/mcp（代理则 18061/mcp）<br />
                                                    <b>Skills 模式：</b>URL 填 http://localhost:18061/api<br />
                                                    系统按 URL 结尾自动判断（/mcp 或 /api）。
                                                </p>
                                            </>
                                        )}
                                        {xhsMode === "lite" && xhsCfg.cookie?.trim() && (
                                            <p className="menu-desc">当前使用 Lite 模式（地址：{getProxyWorkerUrl()}/api）</p>
                                        )}
                                    </div>
                                </>
                            ))}
                            <button type="button" className="ui-btn ui-btn-primary py-2.5 ts-13" style={{ fontWeight: 800 }} onClick={() => persistConfig()}>保存配置</button>
                        </div>
                    )}
                </>
            )}
        </div>
    );
}

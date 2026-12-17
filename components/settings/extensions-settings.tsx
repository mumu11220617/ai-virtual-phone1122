"use client";

import { useEffect, useMemo, useState } from "react";
import { Book, Globe, Newspaper, Notebook, Plus, StickyNote, Sun, Trash2 } from "lucide-react";
import { Input, Select, Textarea, Toggle } from "@/components/ui/form";
import { loadCharacters } from "@/lib/character-storage";
import { createMcpServer, loadMcpServers, saveMcpServers } from "@/lib/tool-storage";
import { discoverMcpTools } from "@/lib/tool-executor";
import type { McpServerConfig } from "@/lib/settings-types";
import { kvGet, kvSet, registerKvMigration } from "@/lib/kv-db";
import {
    defaultRealtimeConfig,
    loadRealtimeConfig,
    saveRealtimeConfig,
    type RealtimeConfig,
} from "@/lib/realtime/config";
import {
    REALTIME_NEWS_PICK_COUNT,
    WEATHER_SOURCE_LABELS,
    fetchWeatherFromSource,
    fetchWeatherOrThrow,
    type FreeWeatherSource,
    type WeatherSource,
} from "@/lib/realtime/realtimeWorldCore";
import { NotionManager, FeishuManager, RealtimeContextManager } from "@/lib/realtime/realtimeContext";
import { resolveXhsDeploymentMode } from "@/lib/realtime/xhsMcpConfig";
import { XhsMcpClient } from "@/lib/realtime/xhsMcpClient";
import { getProxyWorkerUrl } from "@/lib/realtime/proxyWorker";
import { HOLIDAY_COUNTRIES, loadHolidayCalendar } from "@/lib/realtime/userHolidays";
import { MALAYSIA_HOLIDAY_REGIONS } from "@/lib/realtime/malaysiaHolidayRegions";
import {
    loadUserLocationConfig,
    MAX_PRIVACY_REGIONS,
    type UserLocationConfig,
} from "@/lib/realtime/userLocationPrivacy";
import { getUserLocationPreview, saveUserLocationConfig } from "@/lib/realtime/userLocation";
import { describeDevicePositionError, getCurrentPositionSmart } from "@/lib/realtime/geo";
import {
    getMcdToken, setMcdToken as saveMcdToken, isMcdEnabled, setMcdEnabled as saveMcdEnabled,
    testMcdConnection, resetMcdSession,
} from "@/lib/realtime/mcdMcpClient";
import {
    getLuckinToken, setLuckinToken as saveLuckinToken, isLuckinEnabled, setLuckinEnabled as saveLuckinEnabled,
    testLuckinConnection, resetLuckinSession,
} from "@/lib/realtime/luckinMcpClient";

const MCP_NATIVE_TOOLS_KEY = "ai_phone_mcp_native_tools_v1";
const MCP_CLOUD_DESTRUCTIVE_KEY = "ai_phone_mcp_allow_cloud_destructive_v1";
registerKvMigration(MCP_NATIVE_TOOLS_KEY);
registerKvMigration(MCP_CLOUD_DESTRUCTIVE_KEY);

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
type GroupId = "environment" | "feed" | "external";
type RealtimePage = "location" | "weather" | "holidays" | "news" | "xhs" | "notion" | "feishu" | "orders";

const GROUP_TABS: { id: GroupId; label: string; pages: RealtimePage[]; pageLabels: Record<string, string> }[] = [
    { id: "environment", label: "环境感知", pages: ["location", "weather", "holidays"], pageLabels: { location: "定位", weather: "天气", holidays: "节假日" } },
    { id: "feed", label: "资讯动态", pages: ["news", "xhs"], pageLabels: { news: "新闻与网页读取", xhs: "小红书" } },
    { id: "external", label: "外部服务", pages: ["notion", "feishu", "orders"], pageLabels: { notion: "Notion", feishu: "飞书", orders: "点单服务" } },
];

/* ── MCP 悬浮配置面（照糯米机 McpConnectionConsole 的排版） ── */
export function McpManageSheet({ onClose, onNotice }: { onClose: () => void; onNotice?: (msg: string) => void }) {
    const [servers, setServers] = useState<McpServerConfig[]>(() => loadMcpServers());
    const [editingId, setEditingId] = useState<string | null>(null);
    const [isNew, setIsNew] = useState(false);
    const [draft, setDraft] = useState<McpServerConfig | null>(null);
    const [testingId, setTestingId] = useState<string | null>(null);
    const [statuses, setStatuses] = useState<Record<string, string>>({});
    const [useNativeTools, setUseNativeTools] = useState(() => kvGet(MCP_NATIVE_TOOLS_KEY) !== "0");
    const [allowDestructive, setAllowDestructive] = useState(() => kvGet(MCP_CLOUD_DESTRUCTIVE_KEY) === "1");

    const live = servers.filter(s => s.enabled && (s.discoveredTools?.length || 0) > 0);
    const toolCount = live.reduce((n, s) => n + (s.discoveredTools?.length || 0), 0);

    const persist = (next: McpServerConfig[]) => {
        setServers(next);
        saveMcpServers(next);
    };
    const startAdd = () => {
        const base = createMcpServer("", "");
        setDraft({ ...base, name: "", url: "" });
        setIsNew(true);
        setEditingId(base.id);
    };
    const startEdit = (s: McpServerConfig) => {
        setDraft({ ...s });
        setIsNew(false);
        setEditingId(s.id);
    };
    const cancelEdit = () => { setEditingId(null); setDraft(null); setIsNew(false); };
    const confirmEdit = () => {
        if (!draft) return;
        const name = draft.name.trim() || "MCP 服务器";
        const url = draft.url.trim();
        if (!url) { onNotice?.("请填写服务器 URL"); return; }
        const nextServer: McpServerConfig = { ...draft, name, url, updatedAt: Date.now() };
        persist(isNew ? [nextServer, ...servers] : servers.map(s => s.id === nextServer.id ? nextServer : s));
        setEditingId(null);
        setDraft(null);
        setIsNew(false);
    };

    const runTest = async (server: McpServerConfig) => {
        if (!server.url.trim()) { onNotice?.("请先填写服务器 URL"); return; }
        setTestingId(server.id);
        setStatuses(prev => ({ ...prev, [server.id]: "正在协商协议与会话…" }));
        try {
            const tools = await discoverMcpTools(server.url.trim(), server);
            const updated = { ...server, discoveredTools: tools, updatedAt: Date.now() };
            persist(loadMcpServers().map(s => s.id === updated.id ? { ...s, discoveredTools: tools, updatedAt: Date.now() } : s));
            setStatuses(prev => ({ ...prev, [server.id]: tools.length ? `✅ 连接成功 · 发现 ${tools.length} 个工具` : "✅ 连接成功 · 未发现工具" }));
        } catch (e: any) {
            setStatuses(prev => ({ ...prev, [server.id]: `❌ 连接失败：${e?.message || "请求异常"}` }));
        } finally { setTestingId(null); }
    };

    return (
        <div className="modal-overlay modal-overlay-bottom" data-ui="modal" onClick={onClose}
            style={{ position: "fixed", inset: 0, zIndex: 220, background: "rgba(20,25,35,.42)", display: "flex", alignItems: "flex-end", justifyContent: "center" }}>
            <div className="ext-mcp-sheet" role="dialog" aria-label="MCP"
                onClick={e => e.stopPropagation()}
                style={{
                    width: "100%", maxWidth: 520, maxHeight: "86vh", overflowY: "auto",
                    background: "var(--c-card, #fff)", borderRadius: "24px 24px 0 0",
                    padding: "16px 16px calc(20px + env(safe-area-inset-bottom, 0px))",
                    display: "flex", flexDirection: "column", gap: 12,
                    color: "var(--c-text-title)",
                }}>
                <h3 style={{ margin: 0, textAlign: "center", fontSize: 17, fontWeight: 800 }}>MCP</h3>

                <div className="ui-group-card" style={{ display: "flex", flexDirection: "column", gap: 10, padding: 14, borderRadius: 18 }}>
                    <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 10 }}>
                        <div style={{ minWidth: 0 }}>
                            <div className="menu-label" style={{ fontWeight: 800, fontSize: 15 }}>MCP 工具服务器</div>
                            <div className="menu-desc" style={{ marginTop: 4, lineHeight: 1.5 }}>连接 MCP，让角色在聊天时使用你接入的工具。</div>
                            <div className="menu-desc" style={{ marginTop: 2 }}>支持 Streamable HTTP</div>
                        </div>
                        <button type="button" className="ui-btn ui-btn-outline" style={{ flex: "0 0 auto", padding: "7px 10px", fontSize: 12, fontWeight: 700 }}
                            onClick={startAdd}><Plus size={13} /> 添加服务器</button>
                    </div>
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
                        <span className="menu-desc">{live.length} 个已启用 · {toolCount} 个工具</span>
                        <span className="menu-desc">配置保存在本机</span>
                    </div>
                </div>

                <div className="ui-group-card" style={{ padding: 14, borderRadius: 18, display: "flex", flexDirection: "column", gap: 12 }}>
                    <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 10 }}>
                        <div style={{ minWidth: 0 }}>
                            <div className="menu-label" style={{ fontWeight: 800 }}>
                                原生 tools 工具调用
                                <span style={{ marginLeft: 6, fontSize: 10, padding: "1px 6px", borderRadius: 999, background: "rgba(22,163,74,.14)", color: "#15803d" }}>推荐</span>
                            </div>
                            <div className="menu-desc" style={{ marginTop: 4, lineHeight: 1.5 }}>默认使用 tools / function calling；只有中转明确不支持时才关闭。</div>
                        </div>
                        <Toggle checked={useNativeTools} onChange={v => { setUseNativeTools(v); kvSet(MCP_NATIVE_TOOLS_KEY, v ? "1" : "0"); }} />
                    </div>
                    <div style={{ height: 1, background: "var(--c-border, rgba(0,0,0,.06))" }} />
                    <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 10 }}>
                        <div style={{ minWidth: 0 }}>
                            <div className="menu-label" style={{ fontWeight: 800 }}>允许云端执行破坏性工具</div>
                            <div className="menu-desc" style={{ marginTop: 4, lineHeight: 1.5 }}>
                                服务器标为破坏性（如删除）的工具，本机调用前会弹窗问你。开启后，角色在后台/云端也可以直接调用，不再确认。
                            </div>
                        </div>
                        <Toggle checked={allowDestructive} onChange={v => { setAllowDestructive(v); kvSet(MCP_CLOUD_DESTRUCTIVE_KEY, v ? "1" : "0"); }} />
                    </div>
                </div>

                {editingId && draft && (
                    <div className="ui-group-card" style={{ padding: 14, borderRadius: 18, display: "flex", flexDirection: "column", gap: 10 }}>
                        <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                            <label className="menu-desc">名称</label>
                            <Input value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} placeholder="例如：我的笔记库" />
                        </div>
                        <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                            <label className="menu-desc">服务器 URL</label>
                            <Input value={draft.url} onChange={e => setDraft({ ...draft, url: e.target.value })} placeholder="https://mcp-server.example.com" />
                        </div>
                        <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                            <label className="menu-desc">工具描述（可选）</label>
                            <Input value={draft.description || ""} onChange={e => setDraft({ ...draft, description: e.target.value })} placeholder="这段描述会和 MCP 名称一起发给 AI" />
                        </div>
                        <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                            <label className="menu-desc">访问 Token（可选）</label>
                            <Input type="password" value={draft.accessToken || ""} onChange={e => setDraft({ ...draft, accessToken: e.target.value.trim() || undefined })} placeholder="需要鉴权的 MCP 会作为 Bearer Token 发送" />
                        </div>
                        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
                            <span className="menu-desc">直连模式（浏览器直接请求，本机/内网 MCP 必开）</span>
                            <Toggle checked={draft.directFetch ?? false} onChange={v => setDraft({ ...draft, directFetch: v })} />
                        </div>
                        <div style={{ display: "flex", gap: 8 }}>
                            <button type="button" className="ui-btn ui-btn-outline flex-1 py-2 ts-12" onClick={cancelEdit}>取消</button>
                            <button type="button" className="ui-btn ui-btn-primary flex-1 py-2 ts-12" onClick={confirmEdit}>{isNew ? "创建" : "保存"}</button>
                        </div>
                    </div>
                )}

                {servers.length === 0 && !editingId ? (
                    <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 8, padding: "22px 0" }}>
                        <button type="button" onClick={startAdd} aria-label="添加服务器"
                            style={{ width: 52, height: 52, borderRadius: 26, border: "none", display: "grid", placeItems: "center", background: "var(--c-input, rgba(0,0,0,.05))", color: "var(--c-text)" }}>
                            <Plus size={22} />
                        </button>
                        <div className="menu-label" style={{ fontWeight: 800 }}>还没有 MCP 服务器</div>
                        <div className="menu-desc">添加一个 Streamable HTTP 地址即可开始配置。</div>
                    </div>
                ) : (
                    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                        {servers.map(s => (
                            <div key={s.id} className="ui-group-card" style={{ padding: 12, borderRadius: 16, display: "flex", flexDirection: "column", gap: 8 }}>
                                <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                                    <button type="button" onClick={() => startEdit(s)} style={{ flex: 1, minWidth: 0, textAlign: "left", background: "none", border: "none", padding: 0, cursor: "pointer" }}>
                                        <div className="menu-label" style={{ fontWeight: 800 }}>{s.name || "未命名服务器"}</div>
                                        <div className="menu-desc" style={{ marginTop: 2, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                                            {s.description || (s.discoveredTools?.length ? `${s.discoveredTools.length} 个工具` : s.url || "未配置")}
                                        </div>
                                    </button>
                                    <button type="button" className="ui-link-btn" onClick={() => persist(servers.filter(x => x.id !== s.id))} aria-label="删除"><Trash2 size={14} /></button>
                                    <Toggle checked={s.enabled} onChange={v => persist(servers.map(x => x.id === s.id ? { ...x, enabled: v, updatedAt: Date.now() } : x))} />
                                </div>
                                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                                    <button type="button" className="ui-btn ui-btn-outline py-1.5 px-3 ts-11" disabled={testingId === s.id} onClick={() => void runTest(s)}>
                                        {testingId === s.id ? "连接中…" : "测试连接"}
                                    </button>
                                    {s.url && <span className="menu-desc" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", minWidth: 0 }}>{s.url}</span>}
                                </div>
                                {statuses[s.id] && <div className="menu-desc" role="status">{statuses[s.id]}</div>}
                            </div>
                        ))}
                    </div>
                )}

                <button type="button" className="ui-btn ui-btn-outline" style={{ width: "100%", padding: "12px 0", borderRadius: 14, fontWeight: 800 }} onClick={onClose}>关闭</button>
            </div>
        </div>
    );
}

/* ── 设置主页「扩展连接」卡片 ── */
export function ExtensionsCard({ onOpen }: { onOpen: () => void }) {
    const [tab, setTab] = useState<ExtensionTab>("realtime");
    const [config, setConfig] = useState<RealtimeConfig>(() => loadRealtimeConfig());
    const [mcpStats, setMcpStats] = useState({ total: 0, live: 0, tools: 0 });
    const [showMcpSheet, setShowMcpSheet] = useState(false);
    const [showMcpHelp, setShowMcpHelp] = useState(false);
    const refreshMcp = () => {
        const list = loadMcpServers();
        const on = list.filter(s => s.enabled && (s.discoveredTools?.length || 0) > 0);
        setMcpStats({ total: list.length, live: on.length, tools: on.reduce((n, s) => n + (s.discoveredTools?.length || 0), 0) });
    };
    useEffect(() => {
        setConfig(loadRealtimeConfig());
        refreshMcp();
        window.addEventListener("float-realtime-config-updated", () => setConfig(loadRealtimeConfig()));
        return () => window.removeEventListener("float-realtime-config-updated", () => setConfig(loadRealtimeConfig()));
    }, []);
    const items = [
        { label: "天气", on: config.weatherEnabled, Icon: Sun },
        { label: "新闻", on: config.newsEnabled, Icon: Newspaper },
        { label: "Notion", on: config.notionEnabled, Icon: StickyNote },
        { label: "飞书", on: !!config.feishuEnabled, Icon: Notebook },
        { label: "小红书", on: !!config.xhsEnabled || !!config.xhsMcpConfig?.enabled, Icon: Book },
    ];
    return (
        <div className="settings-extensions-card" style={{ background: "var(--c-card, #fff)", borderRadius: 24, padding: 16, display: "flex", flexDirection: "column", gap: 12 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <span style={{ width: 34, height: 34, borderRadius: 12, display: "grid", placeItems: "center", background: "rgba(124,92,240,.12)", color: "#7c5cf0" }}>
                    <Globe size={19} strokeWidth={1.7} />
                </span>
                <span style={{ flex: 1, fontSize: 15.5, fontWeight: 800 }}>扩展连接</span>
            </div>
            <div style={{ display: "flex", gap: 18, borderBottom: "1px solid var(--c-border, rgba(0,0,0,.07))" }}>
                {(["realtime", "mcp"] as const).map(t => (
                    <button key={t} type="button" onClick={() => setTab(t)}
                        style={{
                            background: "none", border: "none", padding: "8px 2px 10px", fontSize: 13.5, fontWeight: 700, cursor: "pointer",
                            color: tab === t ? "var(--c-text-title)" : "var(--c-icon)",
                            borderBottom: tab === t ? "2px solid var(--c-icon-active, #8aa37b)" : "2px solid transparent",
                            marginBottom: -1,
                        }}>{t === "realtime" ? "实时感知" : "MCP"}</button>
                ))}
            </div>
            {tab === "realtime" ? (
                <>
                    <p className="menu-desc" style={{ margin: 0, lineHeight: 1.75, fontSize: 12.5 }}>
                        让AI角色感知真实世界：天气、新闻热点、当前时间。角色可以根据天气关心你、聊聊最近的热点话题。
                    </p>
                    <div style={{ display: "grid", gridTemplateColumns: "repeat(5, minmax(0, 1fr))", gap: 8, textAlign: "center" }}>
                        {items.map(({ label, on, Icon }) => (
                            <div key={label} style={{
                                padding: "12px 2px", borderRadius: 16, fontSize: 11.5, fontWeight: 700,
                                background: on ? "color-mix(in srgb, var(--c-icon-active, #8aa37b) 16%, transparent)" : "var(--c-input, rgba(0,0,0,.035))",
                                color: on ? "var(--c-icon-active, #7a9469)" : "var(--c-icon)",
                            }}>
                                <Icon size={20} strokeWidth={on ? 2.3 : 1.5} style={{ margin: "0 auto 4px" }} />
                                {label}
                            </div>
                        ))}
                    </div>
                    <button type="button" className="ui-btn ui-btn-primary" style={{ width: "100%", padding: "13px 0", borderRadius: 16, fontWeight: 800, background: "var(--c-icon-active, #9cb28b)" }}
                        onClick={onOpen}>配置实时感知</button>
                </>
            ) : (
                <>
                    <p className="menu-desc" style={{ margin: 0, lineHeight: 1.75, fontSize: 12.5 }}>
                        连接标准 MCP 服务器，让聊天可以调用资料库、搜索、笔记或智能家居等工具。
                    </p>
                    <p className="menu-desc" style={{ margin: 0, fontSize: 11, lineHeight: 1.6, paddingLeft: 8, borderLeft: "2px solid var(--c-border, rgba(0,0,0,.08))" }}>
                        需要自行准备 Streamable HTTP 服务；不配置不会影响内置 Sully、记忆或普通聊天。
                    </p>
                    {mcpStats.total > 0 && (
                        <p className="menu-desc" style={{ margin: 0, fontSize: 10.5 }}>
                            已配置 {mcpStats.total} 个服务器 · {mcpStats.live} 个启用中{mcpStats.tools ? ` · 共 ${mcpStats.tools} 个工具` : ""}
                        </p>
                    )}
                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                        <button type="button" className="ui-btn ui-btn-outline" style={{ padding: "12px 0", borderRadius: 16, fontWeight: 800 }}
                            onClick={() => setShowMcpHelp(true)}>MCP 是什么？</button>
                        <button type="button" className="ui-btn ui-btn-primary" style={{ padding: "12px 0", borderRadius: 16, fontWeight: 800, background: "var(--c-icon-active, #9cb28b)" }}
                            onClick={() => setShowMcpSheet(true)}>管理服务器</button>
                    </div>
                </>
            )}

            {showMcpSheet && (
                <McpManageSheet onClose={() => { setShowMcpSheet(false); refreshMcp(); }} />
            )}
            {showMcpHelp && (
                <div className="modal-overlay" onClick={() => setShowMcpHelp(false)}
                    style={{ position: "fixed", inset: 0, zIndex: 230, background: "rgba(20,25,35,.42)", display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}>
                    <div onClick={e => e.stopPropagation()} style={{ width: "min(100%, 440px)", maxHeight: "80vh", overflowY: "auto", background: "var(--c-card, #fff)", borderRadius: 22, padding: 18, display: "flex", flexDirection: "column", gap: 10 }}>
                        <h3 style={{ margin: 0, fontSize: 16, fontWeight: 800 }}>MCP 是什么？</h3>
                        <p className="menu-desc" style={{ lineHeight: 1.7, margin: 0 }}>
                            MCP（Model Context Protocol）是一套开放协议。接上资料库、联网搜索、笔记或智能家居后，角色可以在聊天中调用它们。MCP 配置不会覆盖角色设定、关系或记忆。
                        </p>
                        <p className="menu-desc" style={{ lineHeight: 1.7, margin: 0 }}>
                            ☁️ 用现成的云端 MCP 服务：对方给你一个公网 https 地址（可能还有 Token），直接填进配置即可。<br />
                            🖥️ 跑在自己电脑上：浏览器直接填 http://localhost:端口，想在手机上也能用再配内网穿透。<br />
                            🚀 自己部署到云上：VPS / Cloudflare / Zeabur 等，任何设备随时可用。
                        </p>
                        <p className="menu-desc" style={{ lineHeight: 1.7, margin: 0 }}>
                            🚧 测试连接报「Failed to fetch」？八成是浏览器的 CORS 跨域拦截，可以改用「直连模式」或换支持 CORS 的服务器。
                        </p>
                        <button type="button" className="ui-btn ui-btn-primary" style={{ padding: "10px 0", borderRadius: 14, fontWeight: 800 }} onClick={() => setShowMcpHelp(false)}>知道了</button>
                    </div>
                </div>
            )}
        </div>
    );
}

/* ── 扩展连接设置页：实时感知（三分组 + 底部固定保存） ── */
export function ExtensionsSettings({ onOpenToolbox, onNotice }: { onOpenToolbox?: () => void; onNotice?: (msg: string) => void }) {
    const [group, setGroup] = useState<GroupId>("environment");
    const [page, setPage] = useState<RealtimePage>("location");
    const [config, setConfig] = useState<RealtimeConfig>(() => loadRealtimeConfig());
    const [locationConfig, setLocationConfig] = useState<UserLocationConfig>(() => {
        try { return loadUserLocationConfig(); } catch { return { enabled: false, regions: [] }; }
    });
    const [testStatus, setTestStatus] = useState<Record<string, string>>({});
    const [busy, setBusy] = useState(false);
    const [showCookie, setShowCookie] = useState(false);
    const [showGuide, setShowGuide] = useState(false);
    const [previewText, setPreviewText] = useState("");
    const [mcdToken, setMcdTokenState] = useState(() => getMcdToken());
    const [mcdEnabled, setMcdEnabledState] = useState(() => isMcdEnabled());
    const [mcdStatus, setMcdStatus] = useState("");
    const [mcdTesting, setMcdTesting] = useState(false);
    const [luckinToken, setLuckinTokenState] = useState(() => getLuckinToken());
    const [luckinEnabled, setLuckinEnabledState] = useState(() => isLuckinEnabled());
    const [luckinStatus, setLuckinStatus] = useState("");
    const [luckinTesting, setLuckinTesting] = useState(false);
    const characters = useMemo(() => loadCharacters(), []);

    const currentGroup = GROUP_TABS.find(g => g.id === group) || GROUP_TABS[0];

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
    const persistLocation = (next: UserLocationConfig, silent = false) => {
        try {
            saveUserLocationConfig(next);
            setLocationConfig(next);
            if (!silent) onNotice?.("定位设置已保存");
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
            setStatus(`weather-${target}`, `✅ ${src} · ${weather.city} ${weather.description} ${weather.temp}°C（体感 ${weather.feelsLike}°C）`);
        } catch (e: any) {
            setStatus(`weather-${target}`, `❌ 连接失败：${e?.message || "请稍后重试"}`);
        }
    };

    const testNotion = async () => {
        setStatus("notion", "正在测试…");
        try {
            const r = await NotionManager.testConnection(config.notionApiKey, config.notionDatabaseId);
            setStatus("notion", `${r.success ? "✅" : "❌"} ${r.message}`);
        } catch (e: any) { setStatus("notion", `❌ 失败：${e?.message || "请求异常"}`); }
    };
    const testFeishu = async () => {
        setStatus("feishu", "正在测试…");
        try {
            const r = await FeishuManager.testConnection(config.feishuAppId || "", config.feishuAppSecret || "", config.feishuBaseId || "", config.feishuTableId || "");
            setStatus("feishu", `${r.success ? "✅" : "❌"} ${r.message}`);
        } catch (e: any) { setStatus("feishu", `❌ 失败：${e?.message || "请求异常"}`); }
    };
    const testXhs = async (modeOverride?: "local" | "lite") => {
        setStatus("xhs", "正在测试…");
        const xhs = config.xhsMcpConfig || defaultRealtimeConfig.xhsMcpConfig!;
        const mode = modeOverride || resolveXhsDeploymentMode(xhs, `${getProxyWorkerUrl()}/api`);
        const serverUrl = mode === "lite" ? `${getProxyWorkerUrl()}/api` : (xhs.serverUrl || "");
        if (!serverUrl) { setStatus("xhs", "❌ 请先填写服务器 URL"); return; }
        try {
            const r = await XhsMcpClient.testConnection(serverUrl, mode === "lite" ? xhs.cookie : undefined);
            if (r.connected) {
                setStatus("xhs", `✅ ${r.nickname ? `已连接 ${r.nickname}` : "已连接"}${r.platform ? `（${r.platform === "rednote" ? "RedNote" : "小红书"}）` : ""}${r.tools?.length ? ` · ${r.tools.length} 个工具` : ""}`);
                patchXhs({
                    loggedInNickname: r.nickname || xhs.loggedInNickname,
                    loggedInUserId: r.userId || xhs.loggedInUserId,
                    platform: r.platform || xhs.platform,
                    userXsecToken: r.xsecToken || xhs.userXsecToken,
                });
            } else {
                setStatus("xhs", `❌ ${r.error || "连接失败"}`);
            }
        } catch (e: any) { setStatus("xhs", `❌ 失败：${e?.message || "请求异常"}`); }
    };
    const testNews = async () => {
        setStatus("news", "正在拉取热榜…");
        try {
            const list = await RealtimeContextManager.fetchHotNews(config.newsPlatforms);
            setStatus("news", list.length > 0
                ? `✅ 拉取到 ${list.length} 条热点（每轮随机取 ${REALTIME_NEWS_PICK_COUNT} 条注入）`
                : "❌ 中文热榜没拉到，聊天时会回落到 Brave / Hacker News");
        } catch (e: any) { setStatus("news", `❌ 失败：${e?.message || "请求异常"}`); }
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
        setPreviewText("正在定位…");
        try {
            persistLocation(locationConfig, true);
            const r = await getUserLocationPreview();
            setPreviewText(r.context || r.failureHint || "真实定位已关闭，或本次未取得位置。");
        } catch (e: any) { setPreviewText(e?.message || "本次未取得位置，请稍后重试。"); }
        finally { setBusy(false); }
    };

    const testMcd = async () => {
        if (!mcdToken.trim()) { setMcdStatus("请先填写 MCP Token"); return; }
        setMcdTesting(true); setMcdStatus("正在连接麦当劳 MCP...");
        try {
            const r = await testMcdConnection();
            if (r.ok) {
                const names = (r.tools || []).map(t => t.name).slice(0, 6).join(", ");
                setMcdStatus(`✅ ${r.message}${names ? `\n工具: ${names}${(r.tools || []).length > 6 ? " ..." : ""}` : ""}`);
            } else setMcdStatus(`❌ ${r.message}`);
        } catch (e: any) { setMcdStatus(`❌ ${e?.message || "测试异常"}`); }
        finally { setMcdTesting(false); }
    };
    const testLuckin = async () => {
        if (!luckinToken.trim()) { setLuckinStatus("请先填写 MCP Token"); return; }
        setLuckinTesting(true); setLuckinStatus("正在连接瑞幸 MCP...");
        try {
            const r = await testLuckinConnection();
            if (r.ok) {
                const names = (r.tools || []).map(t => t.name).slice(0, 6).join(", ");
                setLuckinStatus(`✅ ${r.message}${names ? `\n工具: ${names}${(r.tools || []).length > 6 ? " ..." : ""}` : ""}`);
            } else setLuckinStatus(`❌ ${r.message}`);
        } catch (e: any) { setLuckinStatus(`❌ ${e?.message || "测试异常"}`); }
        finally { setLuckinTesting(false); }
    };

    const statusBox = (key: string) => testStatus[key] ? (
        <div className="menu-desc" role="status" style={{
            padding: "8px 10px", borderRadius: 12, fontSize: 11.5, lineHeight: 1.6, whiteSpace: "pre-wrap",
            background: testStatus[key].startsWith("✅") ? "rgba(22,163,74,.12)" : testStatus[key].startsWith("❌") ? "rgba(220,38,38,.12)" : "var(--c-input, rgba(0,0,0,.04))",
            color: testStatus[key].startsWith("✅") ? "#15803d" : testStatus[key].startsWith("❌") ? "#dc2626" : "var(--c-text)",
        }}>{testStatus[key]}</div>
    ) : null;

    const bigCard = (children: React.ReactNode) => (
        <div style={{ background: "var(--c-card, #fff)", borderRadius: 22, padding: 16, display: "flex", flexDirection: "column", gap: 12 }}>
            {children}
        </div>
    );
    const cardHead = (title: string, enabled: boolean, onToggle: (v: boolean) => void, sub?: string) => (
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
            <div style={{ minWidth: 0 }}>
                <div className="menu-label" style={{ fontWeight: 800, fontSize: 15 }}>{title}</div>
                {sub && <div className="menu-desc" style={{ marginTop: 2 }}>{sub}</div>}
            </div>
            <Toggle checked={enabled} onChange={onToggle} />
        </div>
    );

    const xhsCfg = config.xhsMcpConfig || defaultRealtimeConfig.xhsMcpConfig!;
    const xhsMode = resolveXhsDeploymentMode(xhsCfg, `${getProxyWorkerUrl()}/api`);
    const canSeeSelected = locationConfig.characterIds;

    return (
        <div className="settings-extensions-page" style={{ display: "flex", flexDirection: "column", gap: 12, paddingBottom: 92 }}>
            {/* 顶部三大分组 */}
            <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 6, background: "var(--c-input, rgba(0,0,0,.04))", padding: 4, borderRadius: 16 }}>
                {GROUP_TABS.map(g => (
                    <button key={g.id} type="button"
                        onClick={() => { setGroup(g.id); setPage(g.pages[0]); }}
                        style={{
                            padding: "9px 4px", border: "none", borderRadius: 12, fontSize: 13, fontWeight: 700, cursor: "pointer",
                            background: group === g.id ? "var(--c-card, #fff)" : "transparent",
                            color: group === g.id ? "var(--c-text-title)" : "var(--c-icon)",
                            boxShadow: group === g.id ? "0 2px 8px rgba(0,0,0,.06)" : "none",
                        }}>{g.label}</button>
                ))}
            </div>
            {/* 分组内子页胶囊 */}
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                {currentGroup.pages.map(p => (
                    <button key={p} type="button" onClick={() => setPage(p)}
                        style={{
                            padding: "6px 14px", borderRadius: 999, fontSize: 12.5, fontWeight: 700, cursor: "pointer",
                            border: page === p ? "1px solid var(--c-icon-active, #9cb28b)" : "1px solid transparent",
                            background: page === p ? "var(--c-card, #fff)" : "var(--c-input, rgba(0,0,0,.035))",
                            color: page === p ? "var(--c-text-title)" : "var(--c-icon)",
                        }}>{currentGroup.pageLabels[p]}</button>
                ))}
            </div>

            {group === "environment" && page === "location" && (
                <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                    {bigCard(
                        <>
                            {cardHead("真实定位", locationConfig.enabled, v => setLocationConfig(prev => ({ ...prev, enabled: v })))}
                            {locationConfig.enabled && (
                                <>
                                    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                                        <label className="menu-desc" style={{ fontWeight: 700, fontSize: 13 }}>定位方式</label>
                                        <Select value={locationConfig.provider || "basic"}
                                            onChange={e => setLocationConfig(prev => ({ ...prev, provider: e.target.value as UserLocationConfig["provider"] }))}>
                                            <option value="basic">免费 · 全球大概地区，不用填 Key</option>
                                            <option value="amap">高德 · 街道和附近地点，需要填 Key</option>
                                            <option value="geoapify">全球 · 街道地址，Geoapify 免费 Key</option>
                                        </Select>
                                    </div>
                                    {locationConfig.provider === "amap" && (
                                        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                                            <label className="menu-desc" style={{ fontWeight: 700, fontSize: 13 }}>高德 Web服务 Key</label>
                                            <Input type="password" placeholder="粘贴高德 Web服务 Key" value={locationConfig.amapKey || ""}
                                                onChange={e => setLocationConfig(prev => ({ ...prev, amapKey: e.target.value }))} />
                                            <p className="menu-desc" style={{ lineHeight: 1.6 }}>还没有 Key？去高德申请时选「Web服务」，不是「Web端 JS API」。</p>
                                        </div>
                                    )}
                                    {locationConfig.provider === "geoapify" && (
                                        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                                            <label className="menu-desc" style={{ fontWeight: 700, fontSize: 13 }}>Geoapify API Key</label>
                                            <Input type="password" placeholder="粘贴 Geoapify Key" value={locationConfig.geoapifyKey || ""}
                                                onChange={e => setLocationConfig(prev => ({ ...prev, geoapifyKey: e.target.value }))} />
                                        </div>
                                    )}
                                    <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                                        <span className="menu-desc" style={{ fontWeight: 700 }}>地址缓存时间</span>
                                        <Select style={{ width: 130 }} value={String(locationConfig.cacheMinutes ?? 10)}
                                            onChange={e => setLocationConfig(prev => ({ ...prev, cacheMinutes: Number(e.target.value) }))}>
                                            {[[0, "关闭"], [10, "10 分钟"], [30, "30 分钟"], [180, "3 小时"], [360, "6 小时"], [720, "12 小时"]].map(([m, label]) => (
                                                <option key={m} value={m}>{label}</option>
                                            ))}
                                        </Select>
                                    </div>
                                    <p className="menu-desc" style={{ lineHeight: 1.65 }}>默认十分钟内，如果手机位置移动不到 50 米，会复用地址，省去一次地图 API 调用。每轮仍先确认当前位置和隐藏地点。</p>
                                    <div style={{ borderTop: "1px solid var(--c-border, rgba(0,0,0,.06))", paddingTop: 10, display: "flex", flexDirection: "column", gap: 6 }}>
                                        <span className="menu-label" style={{ fontWeight: 800 }}>可见角色</span>
                                        <span className="menu-desc">{canSeeSelected === undefined ? "所有角色可见 · 点击单独授权" : `仅选中的 ${characters.filter(c => canSeeSelected.includes(c.id)).length} 位角色可见`}</span>
                                        <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                                            {characters.map(c => {
                                                const visible = canSeeSelected === undefined || canSeeSelected.includes(c.id);
                                                return (
                                                    <button key={c.id} type="button"
                                                        style={{
                                                            padding: "5px 12px", borderRadius: 999, fontSize: 12, fontWeight: 700, cursor: "pointer", border: "none",
                                                            background: visible ? "var(--c-icon-active, #9cb28b)" : "var(--c-input, rgba(0,0,0,.04))",
                                                            color: visible ? "#fff" : "var(--c-text)",
                                                        }}
                                                        onClick={() => {
                                                            const base = canSeeSelected === undefined ? characters.map(x => x.id) : canSeeSelected;
                                                            const next = visible ? base.filter(id => id !== c.id) : [...base, c.id];
                                                            setLocationConfig(prev => ({ ...prev, characterIds: next }));
                                                        }}>{c.name}</button>
                                                );
                                            })}
                                        </div>
                                    </div>
                                    <div style={{ borderTop: "1px solid var(--c-border, rgba(0,0,0,.06))", paddingTop: 10, display: "flex", flexDirection: "column", gap: 8 }}>
                                        <span className="menu-label" style={{ fontWeight: 800 }}>隐藏地点 · {locationConfig.regions.length}/{MAX_PRIVACY_REGIONS}</span>
                                        {locationConfig.regions.map(region => (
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
                                        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                                            <button type="button" className="ui-btn ui-btn-outline py-2 ts-12" disabled={busy || locationConfig.regions.length >= MAX_PRIVACY_REGIONS}
                                                onClick={() => void addCurrentRegion()}>把当前位置设为隐藏地点</button>
                                            <button type="button" className="ui-btn ui-btn-outline py-2 ts-12"
                                                disabled={locationConfig.regions.length >= MAX_PRIVACY_REGIONS}
                                                onClick={() => setLocationConfig(prev => ({
                                                    ...prev,
                                                    regions: [...prev.regions, { id: `region_${Date.now()}`, name: "隐藏地点", latitude: NaN, longitude: NaN, radiusKm: 3 }],
                                                }))}>手动填写位置</button>
                                        </div>
                                    </div>
                                    <div style={{ borderTop: "1px solid var(--c-border, rgba(0,0,0,.06))", paddingTop: 10, display: "flex", flexDirection: "column", gap: 8 }}>
                                        <span className="menu-label" style={{ fontWeight: 800 }}>角色能看到什么</span>
                                        <button type="button" className="ui-btn ui-btn-primary" style={{ padding: "11px 0", borderRadius: 14, fontWeight: 800 }}
                                            disabled={busy} onClick={() => void previewLocation()}>
                                            {busy ? "正在定位…" : "定位并预览"}
                                        </button>
                                        {previewText && <div className="menu-desc" role="status" style={{ whiteSpace: "pre-wrap", lineHeight: 1.65 }}>{previewText}</div>}
                                        <p className="menu-desc" style={{ lineHeight: 1.6 }}>预览会先保存当前设置。</p>
                                    </div>
                                </>
                            )}
                        </>
                    )}
                </div>
            )}

            {group === "environment" && page === "weather" && (
                <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                    {bigCard(
                        <>
                            {cardHead("天气感知", config.weatherEnabled, v => patch({ weatherEnabled: v }))}
                            {config.weatherEnabled && (
                                <>
                                    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                                        <label className="menu-desc" style={{ fontWeight: 700, fontSize: 12.5 }}>OpenWeatherMap API Key（可选）</label>
                                        <Input value={config.weatherApiKey} onChange={e => patch({ weatherApiKey: e.target.value })} placeholder="留空可选免费源 1 / 2，无需注册" />
                                    </div>
                                    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                                        <label className="menu-desc" style={{ fontWeight: 700, fontSize: 12.5 }}>默认天气城市</label>
                                        <Input value={config.weatherCity} onChange={e => patch({ weatherCity: e.target.value })} placeholder="北京 / Beijing / Shanghai" />
                                    </div>
                                    {!config.weatherApiKey?.trim() && (
                                        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                                            <label className="menu-desc" style={{ fontWeight: 700, fontSize: 12.5 }}>首选免费天气源</label>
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
                                    <div style={{ borderTop: "1px solid var(--c-border, rgba(0,0,0,.06))", paddingTop: 10, display: "flex", flexDirection: "column", gap: 8 }}>
                                        <label className="menu-desc" style={{ fontWeight: 700, fontSize: 12.5 }}>角色专属天气城市（留空继承默认城市）</label>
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
                            )}
                        </>
                    )}
                </div>
            )}

            {group === "environment" && page === "holidays" && (
                <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                    {bigCard(
                        <>
                            {cardHead("用户当地公共节假日", !!config.userHolidays?.enabled, v => patch({
                                userHolidays: { countryCode: config.userHolidays?.countryCode || "CN", ...(config.userHolidays || {}), enabled: v },
                            }))}
                            {config.userHolidays?.enabled && (
                                <>
                                    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                                        <label className="menu-desc" style={{ fontWeight: 700, fontSize: 12.5 }}>所在国家 / 地区</label>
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
                                        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                                            <label className="menu-desc" style={{ fontWeight: 700, fontSize: 12.5 }}>州属（可选）</label>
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
                                    <p className="menu-desc" style={{ lineHeight: 1.65 }}>开启后，角色会知道今天是不是节假日 / 调休补班日；日期按设备时区。</p>
                                </>
                            )}
                        </>
                    )}
                </div>
            )}

            {group === "feed" && page === "news" && (
                <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                    {bigCard(
                        <>
                            {cardHead("新闻热点", config.newsEnabled, v => patch({ newsEnabled: v }))}
                            {config.newsEnabled && (
                                <>
                                    <p className="menu-desc" style={{ lineHeight: 1.7 }}>默认主源：中文多平台热榜（免鉴权，聊天时角色会自动捕捉热点）。选择要关注的平台：</p>
                                    <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                                        {HOTNEWS_PLATFORM_OPTIONS.map(p => {
                                            const active = (config.newsPlatforms || defaultRealtimeConfig.newsPlatforms || []).includes(p.key);
                                            return (
                                                <button key={p.key} type="button"
                                                    style={{
                                                        padding: "6px 13px", borderRadius: 999, fontSize: 12.5, fontWeight: 700, cursor: "pointer", border: "none",
                                                        background: active ? "var(--c-icon-active, #9cb28b)" : "var(--c-input, rgba(0,0,0,.035))",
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
                                    <div style={{ borderTop: "1px solid var(--c-border, rgba(0,0,0,.06))", paddingTop: 10 }}>
                                        <details>
                                            <summary className="menu-desc" style={{ cursor: "pointer", fontWeight: 700 }}>Brave Search（回落源 · <span style={{ color: "#dc2626" }}>不建议配置</span>）</summary>
                                            <div style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 8 }}>
                                                <p className="menu-desc" style={{ lineHeight: 1.65 }}>
                                                    上面的中文热榜在国内场景比 Brave 好用一万倍，基本不需要配这个。它只是热榜彻底拉不到时的英文回落。
                                                </p>
                                                <Input type="password" value={config.newsApiKey || ""} onChange={e => patch({ newsApiKey: e.target.value })} placeholder="（不建议）brave.com/search/api" />
                                            </div>
                                        </details>
                                    </div>
                                    <button type="button" className="ui-btn ui-btn-outline py-2 ts-12" onClick={() => void testNews()}>测试拉取热榜</button>
                                    {statusBox("news")}
                                </>
                            )}
                        </>
                    )}
                </div>
            )}

            {group === "feed" && page === "xhs" && (
                <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                    {bigCard(
                        <>
                            {cardHead("小红书感知", !!config.xhsEnabled || !!xhsCfg.enabled, v => {
                                patch({ xhsEnabled: v });
                                patchXhs({ enabled: v });
                            })}
                            {(config.xhsEnabled || xhsCfg.enabled) && (
                                <>
                                    <p className="menu-desc" style={{ lineHeight: 1.7 }}>
                                        免电脑、免扫码：粘贴一次小红书 / RedNote cookie，即可搜索、浏览、看详情及互动；国内小红书还支持发帖(带图)。地址已内置，无需填写。
                                    </p>
                                    <p className="menu-desc" style={{ lineHeight: 1.7, color: "#b45309" }}>{XHS_RISK_TEXT}</p>
                                    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                                        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                                            <label className="menu-desc" style={{ fontWeight: 700, fontSize: 12.5 }}>小红书 Cookie</label>
                                            {xhsCfg.cookie?.trim() && (
                                                <button type="button" className="ui-link-btn ts-11" onClick={() => setShowCookie(v => !v)}>
                                                    {showCookie ? "隐藏" : "显示 / 编辑"}
                                                </button>
                                            )}
                                        </div>
                                        {xhsCfg.cookie?.trim() && !showCookie ? (
                                            <div className="ui-group-card" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: 10 }}>
                                                <span className="menu-desc">已填写（{xhsCfg.cookie.trim().length} 字符，已隐藏防截屏泄露）</span>
                                            </div>
                                        ) : (
                                            <Textarea rows={2} value={xhsCfg.cookie || ""}
                                                onFocus={() => setShowCookie(true)}
                                                onChange={e => patchXhs({ cookie: e.target.value, platform: undefined })}
                                                placeholder="a1=...; web_session=...;（从浏览器登录后复制完整 cookie）" />
                                        )}
                                    </div>
                                    <button type="button" className="ui-btn ui-btn-outline py-2 ts-12" onClick={() => void testXhs("lite")}>测试连接</button>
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
                                            <pre className="menu-desc" style={{ whiteSpace: "pre-wrap", lineHeight: 1.65, fontFamily: "inherit" }}>{XHS_COOKIE_GUIDE}</pre>
                                            <button type="button" className="ui-btn ui-btn-outline py-1.5 ts-11" onClick={async () => {
                                                try { await navigator.clipboard.writeText(XHS_COOKIE_GUIDE); onNotice?.("教程已复制"); } catch { onNotice?.("复制失败，请长按手动选择"); }
                                            }}>复制教程</button>
                                        </div>
                                    )}
                                    <p className="menu-desc" style={{ lineHeight: 1.65 }}>
                                        使用说明：Cookie 保存在本机配置中；使用 Lite 时会随请求发送到网络 Worker，用于登录校验和接口签名，当前开源 Worker 不主动留存。建议使用小号，并在退出账号或 Cookie 失效后及时更新。
                                    </p>
                                    <div className="ui-group-card" style={{ display: "flex", flexDirection: "column", gap: 8, padding: 12 }}>
                                        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                                            <span className="menu-label" style={{ fontWeight: 800 }}>旧版本地接入 · MCP / Skills</span>
                                            <Toggle checked={xhsMode === "local" && !!xhsCfg.enabled} onChange={v => {
                                                if (v) { patch({ xhsEnabled: true }); patchXhs({ enabled: true, mode: "local", serverUrl: xhsCfg.mode === "local" ? xhsCfg.serverUrl : "http://localhost:18060/mcp" }); }
                                                else { patch({ xhsEnabled: false }); patchXhs({ enabled: false }); }
                                            }} />
                                        </div>
                                        {xhsMode === "local" && xhsCfg.enabled && (
                                            <>
                                                <Input value={xhsCfg.serverUrl} onChange={e => patchXhs({ serverUrl: e.target.value, mode: "local" })} placeholder="http://localhost:18060/mcp" />
                                                <button type="button" className="ui-btn ui-btn-outline py-2 ts-12" onClick={() => void testXhs("local")}>测试连接</button>
                                                <p className="menu-desc" style={{ lineHeight: 1.65 }}>
                                                    <b>MCP 模式：</b>URL 填 http://localhost:18060/mcp（代理则 18061/mcp）<br />
                                                    <b>Skills 模式：</b>URL 填 http://localhost:18061/api<br />
                                                    系统按 URL 结尾自动判断（/mcp 或 /api）。
                                                </p>
                                            </>
                                        )}
                                    </div>
                                </>
                            )}
                        </>
                    )}
                </div>
            )}

            {group === "external" && page === "notion" && (
                <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                    {bigCard(
                        <>
                            {cardHead("Notion 日记", config.notionEnabled, v => patch({ notionEnabled: v }))}
                            {config.notionEnabled && (
                                <>
                                    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                                        <label className="menu-desc" style={{ fontWeight: 700, fontSize: 12.5 }}>Notion Integration Token</label>
                                        <Input type="password" value={config.notionApiKey} onChange={e => patch({ notionApiKey: e.target.value })} placeholder="ntn_... 或 secret_..." />
                                    </div>
                                    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                                        <label className="menu-desc" style={{ fontWeight: 700, fontSize: 12.5 }}>Database ID</label>
                                        <Input value={config.notionDatabaseId} onChange={e => patch({ notionDatabaseId: e.target.value })} placeholder="从数据库 URL 复制" />
                                    </div>
                                    <button type="button" className="ui-btn ui-btn-outline py-2 ts-12" onClick={() => void testNotion()}>测试 Notion 连接</button>
                                    {statusBox("notion")}
                                    <div style={{ display: "flex", flexDirection: "column", gap: 6, borderTop: "1px solid var(--c-border, rgba(0,0,0,.06))", paddingTop: 10 }}>
                                        <label className="menu-desc" style={{ fontWeight: 700, fontSize: 12.5 }}>笔记数据库 ID（可选）</label>
                                        <Input value={config.notionNotesDatabaseId || ""} onChange={e => patch({ notionNotesDatabaseId: e.target.value })} placeholder="用户日常笔记的数据库 ID" />
                                        <p className="menu-desc" style={{ lineHeight: 1.65 }}>填写后角色可以偶尔看到你的笔记标题，温馨地提起你写的内容。留空则不启用。</p>
                                    </div>
                                    <ol className="menu-desc" style={{ lineHeight: 1.75, paddingLeft: 18 }}>
                                        <li>在 Notion 开发者创建 Integration（ntn_ / secret_ 开头都能用）</li>
                                        <li>创建一个日记数据库，添加「Name」(标题) 和「Date」(日期) 属性</li>
                                        <li>在数据库右上角菜单 Connect 你的 Integration</li>
                                    </ol>
                                </>
                            )}
                        </>
                    )}
                </div>
            )}

            {group === "external" && page === "feishu" && (
                <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                    {bigCard(
                        <>
                            {cardHead("飞书日记", !!config.feishuEnabled, v => patch({ feishuEnabled: v }), "中国区")}
                            {config.feishuEnabled && (
                                <>
                                    <p className="menu-desc" style={{ lineHeight: 1.7 }}>Notion 的中国区替代方案，无需翻墙。使用飞书多维表格存储日记。</p>
                                    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                                        <label className="menu-desc" style={{ fontWeight: 700, fontSize: 12.5 }}>飞书 App ID</label>
                                        <Input value={config.feishuAppId || ""} onChange={e => patch({ feishuAppId: e.target.value })} placeholder="cli_xxxxxxxx" />
                                    </div>
                                    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                                        <label className="menu-desc" style={{ fontWeight: 700, fontSize: 12.5 }}>飞书 App Secret</label>
                                        <Input type="password" value={config.feishuAppSecret || ""} onChange={e => patch({ feishuAppSecret: e.target.value })} placeholder="xxxxxxxxxxxxxxxx" />
                                    </div>
                                    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                                        <label className="menu-desc" style={{ fontWeight: 700, fontSize: 12.5 }}>多维表格 App Token</label>
                                        <Input value={config.feishuBaseId || ""} onChange={e => patch({ feishuBaseId: e.target.value })} placeholder="从多维表格 URL 中获取" />
                                    </div>
                                    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                                        <label className="menu-desc" style={{ fontWeight: 700, fontSize: 12.5 }}>数据表 Table ID</label>
                                        <Input value={config.feishuTableId || ""} onChange={e => patch({ feishuTableId: e.target.value })} placeholder="tblxxxxxxxx" />
                                    </div>
                                    <button type="button" className="ui-btn ui-btn-outline py-2 ts-12" onClick={() => void testFeishu()}>测试读取连接</button>
                                    {statusBox("feishu")}
                                    <p className="menu-desc" style={{ lineHeight: 1.65 }}>测试不会新增记录，只验证凭据、读取权限和 Table ID。读取成功但写入提示 Forbidden，说明还缺新增记录权限。</p>
                                </>
                            )}
                        </>
                    )}
                </div>
            )}

            {group === "external" && page === "orders" && (
                <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                    {bigCard(
                        <>
                            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                                    <span className="menu-label" style={{ fontWeight: 800 }}>麦当劳</span>
                                    <span style={{ fontSize: 10, padding: "1px 7px", borderRadius: 999, background: "var(--c-input, rgba(0,0,0,.05))" }}>官方 MCP</span>
                                </div>
                                <Toggle checked={mcdEnabled} onChange={v => { setMcdEnabledState(v); saveMcdEnabled(v); if (!v) resetMcdSession(); }} />
                            </div>
                            {mcdEnabled && (
                                <>
                                    <p className="menu-desc" style={{ lineHeight: 1.65 }}>
                                        启用后，在聊天里点 + 号 → 麦当劳，发送“麦请求”激活，角色就能为你查菜单、查门店、点麦乐送/到店取餐/团餐、积分兑券、查活动。
                                    </p>
                                    <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                                        <label className="menu-desc">MCP Token（个人）</label>
                                        <Input type="password" value={mcdToken} onChange={e => { setMcdTokenState(e.target.value); saveMcdToken(e.target.value); resetMcdSession(); setMcdStatus(""); }} placeholder="去 open.mcd.cn/mcp 申请" />
                                    </div>
                                    <button type="button" className="ui-btn ui-btn-outline py-2 ts-12" disabled={mcdTesting} onClick={() => void testMcd()}>
                                        {mcdTesting ? "测试中…" : "测试连接"}
                                    </button>
                                    {mcdStatus && <div className="menu-desc" role="status" style={{ whiteSpace: "pre-line", lineHeight: 1.6 }}>{mcdStatus}</div>}
                                    <p className="menu-desc" style={{ lineHeight: 1.65 }}>
                                        1. 访问 open.mcd.cn/mcp 用麦当劳账号登录申请 Token<br />
                                        2. Token 保存在本机配置中，经网络 Worker 转发，不主动留存<br />
                                        3. 下单涉及真实支付，角色会先复述清单等你确认<br />
                                        4. 仅中国大陆（不含港澳台）
                                    </p>
                                </>
                            )}
                        </>
                    )}
                    {bigCard(
                        <>
                            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                                    <span className="menu-label" style={{ fontWeight: 800 }}>瑞幸咖啡</span>
                                    <span style={{ fontSize: 10, padding: "1px 7px", borderRadius: 999, background: "var(--c-input, rgba(0,0,0,.05))" }}>官方 MCP</span>
                                </div>
                                <Toggle checked={luckinEnabled} onChange={v => { setLuckinEnabledState(v); saveLuckinEnabled(v); if (!v) resetLuckinSession(); }} />
                            </div>
                            {luckinEnabled && (
                                <>
                                    <p className="menu-desc" style={{ lineHeight: 1.65 }}>
                                        启用后，在聊天里点 + 号 → 瑞一杯，发送“瑞一杯”激活，角色就能为你查门店、搜咖啡、选规格、下单到店自提、查取餐码。
                                    </p>
                                    <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                                        <label className="menu-desc">MCP Token（个人）</label>
                                        <Input type="password" value={luckinToken} onChange={e => { setLuckinTokenState(e.target.value); saveLuckinToken(e.target.value); resetLuckinSession(); setLuckinStatus(""); }} placeholder="去 open.lkcoffee.com 登录后复制" />
                                    </div>
                                    <button type="button" className="ui-btn ui-btn-outline py-2 ts-12" disabled={luckinTesting} onClick={() => void testLuckin()}>
                                        {luckinTesting ? "测试中…" : "测试连接"}
                                    </button>
                                    {luckinStatus && <div className="menu-desc" role="status" style={{ whiteSpace: "pre-line", lineHeight: 1.6 }}>{luckinStatus}</div>}
                                    <p className="menu-desc" style={{ lineHeight: 1.65 }}>
                                        1. 访问 open.lkcoffee.com 用瑞幸账号登录，复制 Token（有效期约 1 个月）<br />
                                        2. Token 保存在本机配置中，经网络 Worker 转发，不主动留存<br />
                                        3. 下单涉及真实支付，角色会先复述清单等你确认
                                    </p>
                                </>
                            )}
                        </>
                    )}
                </div>
            )}

            {/* 底部固定保存条（照糯米机 SettingsDetailPage footer） */}
            <div style={{
                position: "sticky", bottom: 0, marginTop: 4, padding: "10px 0 calc(10px + env(safe-area-inset-bottom, 0px))",
                background: "linear-gradient(to top, var(--c-page-bg, #f5f6f8) 70%, transparent)",
                display: "flex", gap: 8,
            }}>
                <button type="button" className="ui-btn ui-btn-primary" style={{ flex: 1, padding: "13px 0", borderRadius: 16, fontWeight: 800, background: "var(--c-icon-active, #9cb28b)" }}
                    onClick={() => { persistLocation(locationConfig, true); persistConfig(); }}>保存配置</button>
            </div>
        </div>
    );
}

// float 实时感知配置（天气 / 新闻 / Notion / 飞书 / 小红书），存 kv-db
import { kvGet, kvSet, registerKvMigration } from '../kv-db';
import { getProxyWorkerUrl } from './proxyWorker';
import type { UserHolidayConfig } from './userHolidays';

export interface XhsMcpConfig {
    enabled: boolean;
    mode?: 'local' | 'lite';
    serverUrl: string;
    cookie?: string;
    platform?: 'xhs' | 'rednote';
    rnoteApiKey?: string;
    loggedInUserId?: string;
    loggedInNickname?: string;
    userXsecToken?: string;
}

export interface RealtimeConfig {
    userHolidays?: UserHolidayConfig;
    weatherEnabled: boolean;
    weatherApiKey: string;
    weatherFreeSourceMigration?: 1;
    weatherFreeSource?: import('./weatherSources').FreeWeatherSource;
    weatherCities?: Record<string, string>;
    weatherCity: string;
    newsEnabled: boolean;
    newsApiKey?: string;
    newsPlatforms?: string[];
    notionEnabled: boolean;
    notionApiKey: string;
    notionDatabaseId: string;
    notionNotesDatabaseId?: string;
    feishuEnabled?: boolean;
    feishuAppId?: string;
    feishuAppSecret?: string;
    feishuBaseId?: string;
    feishuTableId?: string;
    xhsEnabled?: boolean;
    xhsMcpConfig?: XhsMcpConfig;
    cacheMinutes: number;
}

const REALTIME_CONFIG_KEY = 'ai_phone_realtime_config_v1';
registerKvMigration(REALTIME_CONFIG_KEY);

export const defaultRealtimeConfig: RealtimeConfig = {
    weatherEnabled: false,
    weatherApiKey: '',
    weatherFreeSource: 'wttr',
    weatherFreeSourceMigration: 1,
    weatherCity: 'Beijing',
    newsEnabled: false,
    newsApiKey: '',
    newsPlatforms: ['weibo', 'zhihu', 'baidu', 'bilibili', 'douyin'],
    notionEnabled: false,
    notionApiKey: '',
    notionDatabaseId: '',
    feishuEnabled: false,
    feishuAppId: '',
    feishuAppSecret: '',
    feishuBaseId: '',
    feishuTableId: '',
    xhsEnabled: false,
    xhsMcpConfig: {
        enabled: false,
        mode: 'lite',
        serverUrl: `${getProxyWorkerUrl()}/api`,
    },
    cacheMinutes: 30,
};

export function loadRealtimeConfig(): RealtimeConfig {
    if (typeof window === 'undefined') return { ...defaultRealtimeConfig };
    try {
        const raw = kvGet(REALTIME_CONFIG_KEY);
        if (!raw) return { ...defaultRealtimeConfig, xhsMcpConfig: { ...defaultRealtimeConfig.xhsMcpConfig! } };
        const parsed = JSON.parse(raw) as Partial<RealtimeConfig>;
        const merged: RealtimeConfig = {
            ...defaultRealtimeConfig,
            ...parsed,
            xhsMcpConfig: {
                ...defaultRealtimeConfig.xhsMcpConfig!,
                ...(parsed.xhsMcpConfig || {}),
            },
        };
        return merged;
    } catch {
        return { ...defaultRealtimeConfig, xhsMcpConfig: { ...defaultRealtimeConfig.xhsMcpConfig! } };
    }
}

export function saveRealtimeConfig(config: RealtimeConfig): void {
    if (typeof window === 'undefined') return;
    try {
        kvSet(REALTIME_CONFIG_KEY, JSON.stringify(config));
        window.dispatchEvent(new CustomEvent('float-realtime-config-updated'));
    } catch { /* ignore */ }
}

"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, BookOpen, Loader2, Plus, Settings2, Square, Trash2, X } from "lucide-react";

import { Avatar } from "@/components/ui/primitives";
import { loadCharacters } from "@/lib/character-storage";
import { loadPresets } from "@/lib/settings-storage";
import { kvGet, kvSet } from "@/lib/kv-db";
import {
  addExtraChapter,
  createExtraWork,
  deleteExtraWork,
  hydrateExtraStorage,
  loadExtraChapters,
  loadExtraWork,
  loadExtraWorks,
  deleteExtraChapter,
} from "@/lib/extra-storage";
import {
  generateExtraChapter,
  listExtraApiOptions,
  listExtraPresetOptions,
  listExtraWorldBookOptions,
} from "@/lib/extra-engine";
import {
  EXTRA_WORD_TIERS,
  getExtraWordTier,
  type ExtraWordTier,
  type ExtraWork,
  type ExtraWorkConfig,
} from "@/lib/extra-types";

type ExtraAppProps = { onClose: () => void };

type ExtraView = "home" | "new" | "write";

const EXTRA_UI_STATE_KEY = "ai_phone_extra_theatre_ui_v1";

type SavedExtraUi = {
  characterId?: string;
  tier?: ExtraWordTier;
  autoTopUp?: boolean;
  memoryEnabled?: boolean;
  presetId?: string;
  apiConfigId?: string;
  worldBookMode?: "follow" | "custom";
  worldBookIds?: string[];
  lastWorkId?: string;
  view?: string;
};

function readSavedExtraUi(): SavedExtraUi | null {
  try {
    const raw = kvGet(EXTRA_UI_STATE_KEY);
    return raw ? (JSON.parse(raw) as SavedExtraUi) : null;
  } catch {
    return null;
  }
}

function formatWhen(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getMonth() + 1}月${date.getDate()}日 ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function wordCount(text: string): number {
  return text.replace(/\s+/g, "").length;
}

export function ExtraTheatreApp({ onClose }: ExtraAppProps) {
  const [ready, setReady] = useState(false);
  const [view, setView] = useState<ExtraView>("home");
  const [version, setVersion] = useState(0);
  const [activeWorkId, setActiveWorkId] = useState<string>("");
  const [error, setError] = useState<string>("");

  // 新建表单
  const [characterId, setCharacterId] = useState("");
  const [titleDraft, setTitleDraft] = useState("");
  const [requirementDraft, setRequirementDraft] = useState("");
  const [tier, setTier] = useState<ExtraWordTier>("5k");
  const [autoTopUp, setAutoTopUp] = useState(true);
  const [memoryEnabled, setMemoryEnabled] = useState(true);
  const [presetId, setPresetId] = useState<string>("");
  const [promptIds, setPromptIds] = useState<Record<string, boolean>>({});
  const [worldBookIds, setWorldBookIds] = useState<string[]>([]);
  const [worldBookMode, setWorldBookMode] = useState<"follow" | "custom">("follow");
  const [apiConfigId, setApiConfigId] = useState<string>("");
  const [showPresetEntries, setShowPresetEntries] = useState(false);

  // 写正文
  const [requirement, setRequirement] = useState("");
  const [generating, setGenerating] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const characters = useMemo(() => loadCharacters(), []);
  const presets = useMemo(() => listExtraPresetOptions(), []);
  const worldBooks = useMemo(() => listExtraWorldBookOptions(), []);
  const apiOptions = useMemo(() => listExtraApiOptions(), []);
  const presetDetail = useMemo(() => loadPresets().find((preset) => preset.id === presetId) || null, [presetId]);

  const works = useMemo(() => (version >= 0 ? loadExtraWorks() : []), [version]);
  const activeWork = useMemo(
    () => (activeWorkId ? loadExtraWork(activeWorkId) : null),
    [activeWorkId, version]
  );
  const chapters = useMemo(
    () => (activeWorkId ? loadExtraChapters(activeWorkId) : []),
    [activeWorkId, version]
  );

  useEffect(() => {
    hydrateExtraStorage().then(() => {
      const list = loadCharacters();
      const saved = readSavedExtraUi();
      if (saved?.characterId && list.some((item) => item.id === saved.characterId)) {
        setCharacterId(saved.characterId);
      } else if (list.length > 0) {
        setCharacterId(list[0].id);
      }
      if (saved?.tier) setTier(saved.tier);
      if (typeof saved?.autoTopUp === "boolean") setAutoTopUp(saved.autoTopUp);
      if (typeof saved?.memoryEnabled === "boolean") setMemoryEnabled(saved.memoryEnabled);
      if (saved?.presetId) setPresetId(saved.presetId);
      if (saved?.apiConfigId) setApiConfigId(saved.apiConfigId);
      if (saved?.worldBookMode === "custom" || saved?.worldBookMode === "follow") setWorldBookMode(saved.worldBookMode);
      if (Array.isArray(saved?.worldBookIds)) setWorldBookIds(saved.worldBookIds);
      if (saved?.lastWorkId) {
        const lastWork = loadExtraWork(saved.lastWorkId);
        if (lastWork) {
          setActiveWorkId(lastWork.id);
          setView("write");
        }
      } else if (saved?.view === "new") {
        setView("new");
      }
      setReady(true);
    });
  }, []);

  // 记住状态：上次角色 / 字数档 / 上次写到哪篇 / 停在哪个页面
  useEffect(() => {
    if (!ready) return;
    try {
      kvSet(EXTRA_UI_STATE_KEY, JSON.stringify({
        characterId,
        tier,
        autoTopUp,
        memoryEnabled,
        presetId,
        apiConfigId,
        worldBookMode,
        worldBookIds,
        lastWorkId: view === "write" ? activeWorkId : "",
        view,
      }));
    } catch { /* 存不下就算了 */ }
  }, [ready, characterId, tier, autoTopUp, memoryEnabled, presetId, apiConfigId, worldBookMode, worldBookIds, view, activeWorkId]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const characterName = (id: string) => characters.find((item) => item.id === id)?.name || "角色";

  const openWork = useCallback((workId: string) => {
    setActiveWorkId(workId);
    setRequirement("");
    setError("");
    setView("write");
    setVersion((v) => v + 1);
  }, []);

  const handleStartNew = () => {
    if (!characterId) return;
    const config: Partial<ExtraWorkConfig> = {
      wordTier: tier,
      autoTopUp,
      memoryEnabled,
      presetId: presetId || null,
      presetPromptIds: presetId && Object.keys(promptIds).length > 0
        ? Object.entries(promptIds).filter(([, on]) => on).map(([id]) => id)
        : null,
      worldBookIds: worldBookMode === "follow" ? null : worldBookIds,
      apiConfigId: apiConfigId || null,
    };
    const fallbackTitle = requirementDraft.trim().replace(/\s+/g, "").slice(0, 14) || `番外 ${formatWhen(new Date().toISOString())}`;
    const work = createExtraWork(characterId, titleDraft.trim() || fallbackTitle, config);
    setActiveWorkId(work.id);
    setRequirement(requirementDraft.trim());
    setTitleDraft("");
    setRequirementDraft("");
    setError("");
    setView("write");
    setVersion((v) => v + 1);
  };

  const handleGenerate = async () => {
    if (!activeWork || generating) return;
    const req = requirement.trim();
    if (!req && chapters.length === 0) {
      setError("先写一句番外要求吧，比如：雨夜他撑着伞在楼下等我……");
      return;
    }
    setError("");
    setGenerating(true);
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const result = await generateExtraChapter(activeWork, chapters, req, { signal: controller.signal });
      if (!result.content.trim()) throw new Error("模型没有返回内容，请重试。");
      addExtraChapter(activeWork.id, { requirement: req, content: result.content, model: result.model });
      setRequirement("");
      setVersion((v) => v + 1);
      requestAnimationFrame(() => {
        const node = scrollRef.current;
        if (node) node.scrollTop = node.scrollHeight;
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (!/abort/i.test(message)) setError(message || "生成失败，请重试。");
    } finally {
      abortRef.current = null;
      setGenerating(false);
    }
  };

  const handleStop = () => {
    abortRef.current?.abort();
  };

  const handleDeleteWork = (workId: string) => {
    deleteExtraWork(workId);
    if (activeWorkId === workId) setActiveWorkId("");
    setVersion((v) => v + 1);
  };

  if (!ready) return null;

  const header = (title: string, onBack: () => void, right?: React.ReactNode) => (
    <div className="extra-header">
      <div className="extra-header-safe" />
      <div className="extra-header-row">
        <button type="button" className="extra-icon-btn" onClick={onBack} aria-label="返回">
          <ArrowLeft size={18} />
        </button>
        <div className="extra-header-title">{title}</div>
        <div className="extra-header-right">{right}</div>
      </div>
    </div>
  );

  // ── 首页：番外列表 ──
  if (view === "home") {
    return (
      <div className="extra-app-shell">
        {header("番外小剧场", onClose, (
          <button
            type="button"
            className="extra-icon-btn extra-icon-btn-primary"
            onClick={() => { setError(""); setView("new"); }}
            aria-label="新建番外"
          >
            <Plus size={18} />
          </button>
        ))}
        <div className="extra-body">
          {works.length === 0 ? (
            <div className="extra-empty">
              <BookOpen size={30} opacity={0.4} />
              <div className="extra-empty-title">还没有番外</div>
              <div className="extra-empty-desc">点右上角 ＋ 新建一篇，选好角色、预设和世界书，就能开写。</div>
            </div>
          ) : (
            works.map((work) => {
              const workChapters = loadExtraChapters(work.id);
              const last = workChapters[workChapters.length - 1];
              const snippet = last ? last.content.replace(/\s+/g, " ").slice(0, 50) : "还没有内容";
              return (
                <div key={work.id} className="extra-work-card">
                  <button type="button" className="extra-work-main" onClick={() => openWork(work.id)}>
                    <div className="extra-work-title">{work.title}</div>
                    <div className="extra-work-meta">
                      {characterName(work.characterId)} · {workChapters.length} 节 · {formatWhen(work.updatedAt)}
                    </div>
                    <div className="extra-work-snippet">{snippet}</div>
                  </button>
                  <button
                    type="button"
                    className="extra-work-del"
                    aria-label="删除这篇番外"
                    onClick={() => handleDeleteWork(work.id)}
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
              );
            })
          )}
        </div>
      </div>
    );
  }

  // ── 新建番外 ──
  if (view === "new") {
    const toggleWorldBook = (id: string) => {
      setWorldBookIds((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]));
    };
    return (
      <div className="extra-app-shell">
        {header("新建番外", () => setView("home"))}
        <div className="extra-body">
          {characters.length === 0 ? (
            <div className="extra-empty">
              <div className="extra-empty-title">还没有角色卡</div>
              <div className="extra-empty-desc">先去创建一个角色，再来写番外。</div>
            </div>
          ) : (
            <>
              <div className="extra-field-label">角色</div>
              <div className="extra-char-grid">
                {characters.map((character) => (
                  <button
                    key={character.id}
                    type="button"
                    className="extra-char-chip"
                    data-active={character.id === characterId ? "true" : undefined}
                    onClick={() => setCharacterId(character.id)}
                  >
                    <Avatar src={character.avatar || undefined} name={character.name} size="md" />
                    <span className="extra-char-name">{character.name}</span>
                  </button>
                ))}
              </div>

              <div className="extra-field-label">标题（可不填，自动起一个）</div>
              <input
                type="text"
                className="extra-input"
                value={titleDraft}
                placeholder="比如：雨夜重逢"
                onChange={(event) => setTitleDraft(event.target.value)}
              />

              <div className="extra-field-label">第一句番外要求</div>
              <textarea
                className="extra-textarea"
                rows={3}
                value={requirementDraft}
                placeholder="比如：雨夜，他没打伞，在楼下等我下班。"
                onChange={(event) => setRequirementDraft(event.target.value)}
              />

              <div className="extra-field-label">字数档</div>
              <div className="extra-tier-grid">
                {EXTRA_WORD_TIERS.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className="extra-tier-chip"
                    data-active={item.id === tier ? "true" : undefined}
                    onClick={() => setTier(item.id)}
                  >
                    <span className="extra-tier-label">{item.label}</span>
                    <span className="extra-tier-hint">{item.hint}</span>
                  </button>
                ))}
              </div>

              <label className="extra-switch-row">
                <input type="checkbox" checked={autoTopUp} onChange={(event) => setAutoTopUp(event.target.checked)} />
                <span>字数不够时自动补写（最多补 2 次）</span>
              </label>
              <label className="extra-switch-row">
                <input type="checkbox" checked={memoryEnabled} onChange={(event) => setMemoryEnabled(event.target.checked)} />
                <span>带上 float 的记忆（核心 + 长期）</span>
              </label>

              <div className="extra-field-label">预设（跟着角色「剧情」绑定也行）</div>
              <select
                className="extra-select"
                value={presetId}
                onChange={(event) => {
                  const next = event.target.value;
                  setPresetId(next);
                  setPromptIds({});
                  setShowPresetEntries(false);
                }}
              >
                <option value="">跟随角色「剧情」绑定</option>
                {presets.map((preset) => (
                  <option key={preset.id} value={preset.id}>{preset.name}（{preset.promptCount} 条）</option>
                ))}
              </select>
              {presetDetail && (presetDetail.prompts || []).some((prompt) => !prompt.marker) && (
                <>
                  <button
                    type="button"
                    className="extra-link-btn"
                    onClick={() => setShowPresetEntries((value) => !value)}
                  >
                    {showPresetEntries ? "收起预设条目" : "挑选预设条目（默认全按预设原样）"}
                  </button>
                  {showPresetEntries && (
                    <div className="extra-check-list">
                      {(presetDetail.prompts || []).filter((prompt) => !prompt.marker).map((prompt) => {
                        const checked = Object.keys(promptIds).length === 0 ? prompt.enabled : Boolean(promptIds[prompt.identifier]);
                        return (
                          <label key={prompt.identifier} className="extra-check-row">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(event) => {
                                const base: Record<string, boolean> = {};
                                for (const item of (presetDetail.prompts || []).filter((p) => !p.marker)) {
                                  base[item.identifier] = Object.keys(promptIds).length === 0 ? item.enabled : Boolean(promptIds[item.identifier]);
                                }
                                base[prompt.identifier] = event.target.checked;
                                setPromptIds(base);
                              }}
                            />
                            <span>{prompt.name || prompt.identifier}</span>
                          </label>
                        );
                      })}
                    </div>
                  )}
                </>
              )}

              <div className="extra-field-label">世界书</div>
              <div className="extra-mode-row">
                <button
                  type="button"
                  className="extra-mode-chip"
                  data-active={worldBookMode === "follow" ? "true" : undefined}
                  onClick={() => setWorldBookMode("follow")}
                >
                  跟随角色「剧情」绑定
                </button>
                <button
                  type="button"
                  className="extra-mode-chip"
                  data-active={worldBookMode === "custom" ? "true" : undefined}
                  onClick={() => setWorldBookMode("custom")}
                >
                  自己选（可多选）
                </button>
              </div>
              {worldBookMode === "follow" ? (
                <div className="extra-hint-text">
                  用 {characterName(characterId)} 在 设置 → 绑定管理 → 剧情 里勾的那几本世界书。
                </div>
              ) : worldBooks.length === 0 ? (
                <div className="extra-hint-text">还没有世界书。</div>
              ) : (
                <div className="extra-check-list">
                  {worldBooks.map((book) => (
                    <label key={book.id} className="extra-check-row">
                      <input
                        type="checkbox"
                        checked={worldBookIds.includes(book.id)}
                        onChange={() => toggleWorldBook(book.id)}
                      />
                      <span>{book.name}（{book.entryCount} 条）</span>
                    </label>
                  ))}
                </div>
              )}

              <div className="extra-field-label">API（默认用角色「剧情」绑定的那个）</div>
              <select className="extra-select" value={apiConfigId} onChange={(event) => setApiConfigId(event.target.value)}>
                <option value="">跟随角色「剧情」绑定</option>
                {apiOptions.map((api) => (
                  <option key={api.id} value={api.id}>{api.name}{api.model ? ` · ${api.model}` : ""}</option>
                ))}
              </select>

              <button type="button" className="extra-primary-btn" onClick={handleStartNew}>
                开始写
              </button>
            </>
          )}
        </div>
      </div>
    );
  }

  // ── 写正文 ──
  if (!activeWork) {
    return (
      <div className="extra-app-shell">
        {header("番外小剧场", () => setView("home"))}
        <div className="extra-body">
          <div className="extra-empty"><div className="extra-empty-desc">这篇番外找不到了。</div></div>
        </div>
      </div>
    );
  }

  const activeTier = getExtraWordTier(activeWork.config.wordTier);
  const totalChars = chapters.reduce((sum, chapter) => sum + wordCount(chapter.content), 0);

  return (
    <div className="extra-app-shell">
      {header(
        activeWork.title,
        () => { setView("home"); setError(""); },
        <Settings2 size={16} style={{ opacity: 0.35 }} />
      )}
      <div className="extra-body" ref={scrollRef}>
        <div className="extra-meta-card">
          <div className="extra-meta-title">{characterName(activeWork.characterId)} · {activeTier.label}</div>
          <div className="extra-meta-sub">
            {chapters.length} 节 · 共 {totalChars} 字
            {activeWork.config.autoTopUp ? " · 自动补足" : ""}
            {activeWork.config.memoryEnabled ? " · 带记忆" : ""}
          </div>
        </div>

        {chapters.map((chapter) => (
          <div key={chapter.id} className="extra-chapter">
            <div className="extra-chapter-head">
              <span className="extra-chapter-index">第 {chapter.index} 节</span>
              <span className="extra-chapter-time">{formatWhen(chapter.createdAt)} · {wordCount(chapter.content)} 字</span>
              <button
                type="button"
                className="extra-chapter-del"
                aria-label="删除这一节"
                onClick={() => { deleteExtraChapter(chapter.id); setVersion((v) => v + 1); }}
              >
                <X size={13} />
              </button>
            </div>
            {chapter.requirement ? (
              <div className="extra-chapter-req">要求：{chapter.requirement}</div>
            ) : null}
            <div className="extra-chapter-content">{chapter.content}</div>
          </div>
        ))}

        {generating ? (
          <div className="extra-generating">
            <Loader2 size={15} className="extra-spin" />
            <span>正在写这一节…（字数不够会自动补写）</span>
          </div>
        ) : null}

        {error ? <div className="extra-error">{error}</div> : null}
      </div>

      <div className="extra-composer">
        <textarea
          className="extra-textarea extra-composer-input"
          rows={2}
          value={requirement}
          placeholder={chapters.length === 0 ? "这一节想怎么写？" : "续写要求（可不填，直接接着写）"}
          onChange={(event) => setRequirement(event.target.value)}
        />
        {generating ? (
          <button type="button" className="extra-send-btn extra-send-stop" onClick={handleStop}>
            <Square size={15} /> 停
          </button>
        ) : (
          <button type="button" className="extra-send-btn" onClick={() => void handleGenerate()}>
            {chapters.length === 0 ? "开始写" : "写下一节"}
          </button>
        )}
      </div>
    </div>
  );
}

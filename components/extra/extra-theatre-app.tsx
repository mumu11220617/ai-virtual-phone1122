"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Archive, ArrowLeft, BookOpen, Check, Loader2, Maximize2, Minimize2, Palette, Pencil, Plus, Search, Square, Star, Trash2, X } from "lucide-react";

import { Avatar } from "@/components/ui/primitives";
import { loadCharacters } from "@/lib/character-storage";
import { loadPresets } from "@/lib/settings-storage";
import { kvGet, kvSet } from "@/lib/kv-db";
import {
  addExtraChapter,
  createExtraScript,
  createExtraWork,
  deleteExtraChapter,
  deleteExtraScript,
  deleteExtraWork,
  hydrateExtraStorage,
  loadExtraChapters,
  loadExtraScripts,
  loadExtraWork,
  loadExtraWorks,
  updateExtraChapter,
  updateExtraScript,
  updateExtraWork,
  importExtraLibrary,
} from "@/lib/extra-storage";
import { downloadFile } from "@/lib/download-utils";
import { buildCategoryReadingHtml, buildExtraBackupZip, readExtraBackupFile, type ExtraBackupFile } from "@/lib/extra-backup";
import {
  describeExtraContext,
  generateExtraChapter,
  summarizeExtraChapters,
  listExtraApiOptions,
  listExtraPresetOptions,
  listExtraWorldBookOptions,
} from "@/lib/extra-engine";
import {
  EXTRA_READING_THEMES,
  EXTRA_WORD_TIERS,
  getExtraTheme,
  getExtraWordTier,
  type ExtraScript,
  type ExtraWordTier,
  type ExtraWork,
  type ExtraWorkConfig,
} from "@/lib/extra-types";

type ExtraAppProps = { onClose: () => void; initialCharacterId?: string | null };

type ExtraView = "home" | "new" | "write" | "scripts" | "backup";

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

function stripThinkForDisplay(text: string): string {
  return (text || "")
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .replace(/<thinking>[\s\S]*?<\/thinking>/gi, "")
    .replace(/<thought>[\s\S]*?<\/thought>/gi, "")
    .replace(/<(?:think|thinking|thought)>[\s\S]*$/i, "")
    .trim();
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

function parseTags(text: string): string[] {
  return text.split(/[,，、\s]+/).map((tag) => tag.trim()).filter(Boolean);
}

export function ExtraTheatreApp({ onClose, initialCharacterId }: ExtraAppProps) {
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

  // 世界书弹窗
  const [wbModalOpen, setWbModalOpen] = useState(false);
  const [wbDraft, setWbDraft] = useState<string[]>([]);

  // 作品库
  const [searchQuery, setSearchQuery] = useState("");
  const [workFilter, setWorkFilter] = useState<string>("all"); // all | fav | 分类名

  // 就地编辑某一节的「要求」文案
  const [editingReqChapterId, setEditingReqChapterId] = useState<string | null>(null);
  const [reqEditDraft, setReqEditDraft] = useState("");

  // 这篇番外的设置（预设/世界书/API/字数档）就地编辑
  const [configEditOpen, setConfigEditOpen] = useState(false);
  const [cfTier, setCfTier] = useState<ExtraWordTier>("5k");
  const [cfAutoTopUp, setCfAutoTopUp] = useState(true);
  const [cfMemory, setCfMemory] = useState(true);
  const [cfPresetId, setCfPresetId] = useState("");
  const [cfApiId, setCfApiId] = useState("");
  const [cfWbMode, setCfWbMode] = useState<"follow" | "custom">("follow");
  const [cfWbIds, setCfWbIds] = useState<string[]>([]);

  // 作品信息编辑弹窗
  const [editingWorkId, setEditingWorkId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editCategory, setEditCategory] = useState("");
  const [editTags, setEditTags] = useState("");
  const [editFavorite, setEditFavorite] = useState(false);

  // 剧本
  const [scriptQuery, setScriptQuery] = useState("");
  const [scriptTagFilter, setScriptTagFilter] = useState<string>("");
  const [editingScriptId, setEditingScriptId] = useState<string | null>(null);
  const [scriptTitle, setScriptTitle] = useState("");
  const [scriptContent, setScriptContent] = useState("");
  const [scriptTags, setScriptTags] = useState("");
  const [scriptPickerOpen, setScriptPickerOpen] = useState(false);
  const [scriptPickerQuery, setScriptPickerQuery] = useState("");

  // 新建页：把要求直接存成剧本
  const [scriptSaveOpen, setScriptSaveOpen] = useState(false);
  const [scriptSaveTitle, setScriptSaveTitle] = useState("");
  const [scriptSaveContent, setScriptSaveContent] = useState("");
  const [scriptSaveTags, setScriptSaveTags] = useState("");

  // 备份 / 导出
  const [backupBusy, setBackupBusy] = useState<string | null>(null);
  const [backupNotice, setBackupNotice] = useState("");
  const [importPreview, setImportPreview] = useState<(ExtraBackupFile & { fileName: string }) | null>(null);

  // P5：模式 / 美化主题 / 摘要
  const [newMode, setNewMode] = useState<"prose" | "html">("prose");
  const [themeOpen, setThemeOpen] = useState(false);
  const [summaryOpen, setSummaryOpen] = useState(false);
  const [summaryBusy, setSummaryBusy] = useState("");

  // 删除确认弹窗（怕手滑）
  const [confirmAction, setConfirmAction] = useState<{
    title: string;
    message?: string;
    confirmLabel?: string;
    onConfirm: () => void;
  } | null>(null);
  const importInputRef = useRef<HTMLInputElement | null>(null);

  // 写正文
  const [requirement, setRequirement] = useState("");
  // 输入框「放大」成整屏写（写长要求用）
  const [composerExpanded, setComposerExpanded] = useState(false);
  // 已经点出去、正在生成的这条「要求」：先显示在正文里（灰框），让人一眼看到指令发出去了
  const [pendingRequirement, setPendingRequirement] = useState("");
  // 正文区是不是已经在最底部（决定右下角悬浮按钮是「↑ 从头看」还是「↓ 最新」）
  const [bodyAtBottom, setBodyAtBottom] = useState(true);
  const [generating, setGenerating] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const characters = useMemo(() => loadCharacters(), []);
  const presets = useMemo(() => listExtraPresetOptions(), []);
  const worldBooks = useMemo(() => listExtraWorldBookOptions(), []);
  const apiOptions = useMemo(() => listExtraApiOptions(), []);
  const presetDetail = useMemo(() => loadPresets().find((preset) => preset.id === presetId) || null, [presetId]);

  const works = useMemo(() => (ready ? loadExtraWorks() : []), [version, ready]);
  const scripts = useMemo(() => (ready ? loadExtraScripts() : []), [version, ready]);
  const activeWork = useMemo(() => (activeWorkId && ready ? loadExtraWork(activeWorkId) : null), [activeWorkId, version, ready]);
  const chapters = useMemo(() => (activeWorkId && ready ? loadExtraChapters(activeWorkId) : []), [activeWorkId, version, ready]);

  useEffect(() => {
    hydrateExtraStorage().then(() => {
      const list = loadCharacters();
      const saved = readSavedExtraUi();
      if (initialCharacterId && list.some((item) => item.id === initialCharacterId)) {
        // 从角色聊天页的 ＋ 进来：直接带这个角色去「新建番外」
        setCharacterId(initialCharacterId);
        setView("new");
        setReady(true);
        return;
      }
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
      if (saved?.view === "write" && saved?.lastWorkId) {
        const lastWork = loadExtraWork(saved.lastWorkId);
        if (lastWork) {
          setActiveWorkId(lastWork.id);
          setView("write");
        }
      } else if (saved?.view === "new" || saved?.view === "scripts") {
        setView(saved.view);
      }
      setReady(true);
    });
  }, []);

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
    return () => { abortRef.current?.abort(); };
  }, []);

  // 点进一篇番外：只有一节 → 从头看；多节 → 直接跳到最新那一节（省得从头翻）
  useEffect(() => {
    if (view !== "write" || !activeWorkId) return;
    const raf = requestAnimationFrame(() => {
      const node = scrollRef.current;
      if (!node) return;
      const chs = loadExtraChapters(activeWorkId);
      const toBottom = chs.length > 1;
      node.scrollTop = toBottom ? node.scrollHeight : 0;
      setBodyAtBottom(toBottom);
    });
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, activeWorkId]);

  const characterName = useCallback(
    (id: string) => characters.find((item) => item.id === id)?.name || "角色",
    [characters]
  );

  const categories = useMemo(
    () => Array.from(new Set(works.map((work) => (work.category || "").trim()).filter(Boolean))) as string[],
    [works]
  );

  const scriptTagList = useMemo(
    () => Array.from(new Set(scripts.flatMap((script) => script.tags || []).map((tag) => tag.trim()).filter(Boolean))),
    [scripts]
  );

  const filteredWorks = useMemo(() => {
    const keyword = searchQuery.trim().toLowerCase();
    return works.filter((work) => {
      if (workFilter === "fav" && !work.favorite) return false;
      if (workFilter !== "all" && workFilter !== "fav" && (work.category || "") !== workFilter) return false;
      if (!keyword) return true;
      if (work.title.toLowerCase().includes(keyword)) return true;
      if ((work.category || "").toLowerCase().includes(keyword)) return true;
      if ((work.tags || []).some((tag) => tag.toLowerCase().includes(keyword))) return true;
      if (characterName(work.characterId).toLowerCase().includes(keyword)) return true;
      return loadExtraChapters(work.id).some(
        (chapter) => chapter.content.toLowerCase().includes(keyword) || chapter.requirement.toLowerCase().includes(keyword)
      );
    });
  }, [works, workFilter, searchQuery, characterName]);

  const filteredScripts = useMemo(() => {
    const keyword = scriptQuery.trim().toLowerCase();
    return scripts.filter((script) => {
      if (scriptTagFilter && !(script.tags || []).includes(scriptTagFilter)) return false;
      if (!keyword) return true;
      return (
        script.title.toLowerCase().includes(keyword) ||
        script.content.toLowerCase().includes(keyword) ||
        (script.tags || []).some((tag) => tag.toLowerCase().includes(keyword))
      );
    });
  }, [scripts, scriptQuery, scriptTagFilter]);

  const openWork = useCallback((workId: string) => {
    setActiveWorkId(workId);
    setRequirement("");
    setError("");
    setView("write");
    setVersion((v) => v + 1);
  }, []);

  const openWorkConfigEditor = useCallback((work: ExtraWork) => {
    const cfg = work.config || {};
    setCfTier(cfg.wordTier || "5k");
    setCfAutoTopUp(cfg.autoTopUp !== false);
    setCfMemory(cfg.memoryEnabled !== false);
    setCfPresetId(cfg.presetId || "");
    setCfApiId(cfg.apiConfigId || "");
    const customIds = Array.isArray(cfg.worldBookIds) ? cfg.worldBookIds : null;
    setCfWbMode(customIds ? "custom" : "follow");
    setCfWbIds(customIds || []);
    setConfigEditOpen(true);
  }, []);

  const saveWorkConfig = useCallback((work: ExtraWork) => {
    const prevPreset = work.config.presetId || "";
    updateExtraWork(work.id, {
      config: {
        wordTier: cfTier,
        autoTopUp: cfAutoTopUp,
        memoryEnabled: cfMemory,
        presetId: cfPresetId || null,
        presetPromptIds: cfPresetId === prevPreset ? (work.config.presetPromptIds ?? null) : null,
        apiConfigId: cfApiId || null,
        worldBookIds: cfWbMode === "follow" ? null : cfWbIds,
      },
    });
    setConfigEditOpen(false);
    setVersion((v) => v + 1);
  }, [cfTier, cfAutoTopUp, cfMemory, cfPresetId, cfApiId, cfWbMode, cfWbIds]);

  const handleStartNew = () => {
    if (!characterId) return;
    // 忘点「保存为剧本」也不怕：开写时自动把这段番外要求存成一条剧本（内容重复就不重复存）
    const autoRequirement = requirementDraft.trim();
    if (autoRequirement) {
      const alreadySaved = loadExtraScripts().some((script) => script.content.trim() === autoRequirement);
      if (!alreadySaved) {
        createExtraScript({
          title: titleDraft.trim() || autoRequirement.slice(0, 12),
          content: autoRequirement,
          tags: ["自动保存"],
        });
      }
    }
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
    if (newMode !== "prose") updateExtraWork(work.id, { mode: newMode });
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
    if (req) {
      // 指令立刻「发出去」：输入框清空，正文里先出灰框，等正文写完再换成正式那一节
      setPendingRequirement(req);
      setRequirement("");
      requestAnimationFrame(() => {
        const node = scrollRef.current;
        if (node) node.scrollTop = node.scrollHeight;
      });
    }
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const result = await generateExtraChapter(activeWork, chapters, req, { signal: controller.signal });
      if (!result.content.trim()) throw new Error("模型没有返回内容，请重试。");
      if (req) {
        const duplicated = loadExtraScripts().some((script) => script.content.trim() === req);
        if (!duplicated) {
          createExtraScript({ title: `${activeWork.title} · 第${chapters.length + 1}节要求`.slice(0, 30), content: req, tags: ["自动保存"] });
        }
      }
      const addedChapter = addExtraChapter(activeWork.id, { requirement: req, content: result.content, model: result.model });
      setPendingRequirement("");
      setRequirement("");
      setVersion((v) => v + 1);
      if (addedChapter.index % 10 === 0) {
        void triggerSummary(activeWork.id, addedChapter.index);
      }
      requestAnimationFrame(() => {
        const node = scrollRef.current;
        if (node) node.scrollTop = node.scrollHeight;
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (!/abort/i.test(message)) setError(message || "生成失败，请重试。");
      // 没写成就把刚才那条指令放回输入框，别让她白打一遍
      if (req) setRequirement((cur) => (cur.trim() ? cur : req));
    } finally {
      abortRef.current = null;
      setGenerating(false);
      setPendingRequirement("");
    }
  };

  const handleRegenerateLast = () => {
    if (!activeWork || generating) return;
    const last = chapters[chapters.length - 1];
    if (!last) {
      setError("还没有可重新生成的章节。");
      return;
    }
    setConfirmAction({
      title: `重新生成第 ${last.index} 节？`,
      message: `会用新生成的内容覆盖这一节现在的正文（约 ${wordCount(last.content)} 字），旧内容找不回来。`,
      confirmLabel: "重新生成",
      onConfirm: () => { void doRegenerateLast(last.id); },
    });
  };

  const doRegenerateLast = async (chapterId: string) => {
    if (!activeWork || generating) return;
    const last = chapters.find((chapter) => chapter.id === chapterId);
    if (!last) return;
    // 她在输入框里新写的指令也算数：有就用新的，没有再沿用这一节原来的要求
    const typed = requirement.trim();
    const usedRequirement = typed || last.requirement || "";
    setError("");
    setGenerating(true);
    const controller = new AbortController();
    abortRef.current = controller;
    // 重新生成：先把这一节旧正文清掉（她要求旧内容不该还留着），要求框立刻换成这次用的那条 → 一眼看得出发出去了
    updateExtraChapter(last.id, { content: "", requirement: usedRequirement });
    if (typed) setRequirement("");
    setVersion((v) => v + 1);
    try {
      const before = chapters.filter((chapter) => chapter.id !== last.id);
      const result = await generateExtraChapter(activeWork, before, usedRequirement, { signal: controller.signal });
      if (!result.content.trim()) throw new Error("模型没有返回内容，请重试。");
      updateExtraChapter(last.id, { content: result.content, model: result.model });
      setVersion((v) => v + 1);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (!/abort/i.test(message)) setError(message || "生成失败，请重试。");
      if (typed) setRequirement((cur) => (cur.trim() ? cur : typed));
    } finally {
      abortRef.current = null;
      setGenerating(false);
    }
  };

  const handleStop = () => abortRef.current?.abort();

  // 每 10 节生成一条滚动摘要；每 100 节再汇总一条大总结（HTML 作品不做）
  const triggerSummary = async (workId: string, upTo: number) => {
    try {
      const workNow = loadExtraWork(workId);
      if (!workNow || workNow.mode === "html") return;
      setSummaryBusy("正在整理十节摘要…");
      const chaptersNow = loadExtraChapters(workId);
      const tenText = await summarizeExtraChapters(workNow, chaptersNow, "ten");
      if (tenText) {
        const fresh = loadExtraWork(workId);
        if (fresh) {
          const others = (fresh.summaries || []).filter((item) => !(item.kind === "ten" && item.upTo === upTo));
          updateExtraWork(workId, {
            summaries: [...others, { id: `sum_${upTo}_${Date.now()}`, kind: "ten", upTo, content: tenText, createdAt: new Date().toISOString() }],
          });
        }
      }
      if (upTo % 100 === 0) {
        setSummaryBusy("正在整理百节大总结…");
        const fresh = loadExtraWork(workId);
        if (fresh) {
          const hundredText = await summarizeExtraChapters(fresh, loadExtraChapters(workId), "hundred");
          if (hundredText) {
            const again = loadExtraWork(workId);
            if (again) {
              const others = (again.summaries || []).filter((item) => !(item.kind === "hundred" && item.upTo === upTo));
              updateExtraWork(workId, {
                summaries: [...others, { id: `sumh_${upTo}_${Date.now()}`, kind: "hundred", upTo, content: hundredText, createdAt: new Date().toISOString() }],
              });
            }
          }
        }
      }
      setVersion((v) => v + 1);
    } catch (err) {
      console.warn("[ExtraTheatre] 摘要生成失败（不影响正文）：", err);
    } finally {
      setSummaryBusy("");
    }
  };

  const handleDeleteWork = (workId: string) => {
    deleteExtraWork(workId);
    if (activeWorkId === workId) setActiveWorkId("");
    if (editingWorkId === workId) setEditingWorkId(null);
    setVersion((v) => v + 1);
  };

  const toggleWorkFavorite = (work: ExtraWork) => {
    updateExtraWork(work.id, { favorite: !work.favorite, updatedAt: work.updatedAt });
    setVersion((v) => v + 1);
  };

  // ── 作品信息编辑 ──
  const openEditWork = (work: ExtraWork) => {
    setEditingWorkId(work.id);
    setEditTitle(work.title);
    setEditCategory(work.category || "");
    setEditTags((work.tags || []).join("，"));
    setEditFavorite(Boolean(work.favorite));
  };
  const saveEditWork = () => {
    if (!editingWorkId) return;
    updateExtraWork(editingWorkId, {
      title: editTitle.trim() || "未命名番外",
      category: editCategory.trim() || undefined,
      tags: parseTags(editTags),
      favorite: editFavorite,
    });
    setEditingWorkId(null);
    setVersion((v) => v + 1);
  };

  // ── 剧本编辑 ──
  const openNewScript = () => {
    setEditingScriptId("__new__");
    setScriptTitle("");
    setScriptContent("");
    setScriptTags("");
  };
  const openEditScript = (script: ExtraScript) => {
    setEditingScriptId(script.id);
    setScriptTitle(script.title);
    setScriptContent(script.content);
    setScriptTags((script.tags || []).join("，"));
  };
  const saveScript = () => {
    if (!editingScriptId) return;
    const content = scriptContent.trim();
    if (!content) return;
    const payload = { title: scriptTitle.trim() || "未命名剧本", content, tags: parseTags(scriptTags) };
    if (editingScriptId === "__new__") createExtraScript(payload);
    else updateExtraScript(editingScriptId, payload);
    setEditingScriptId(null);
    setVersion((v) => v + 1);
  };
  const removeScript = (scriptId: string) => {
    deleteExtraScript(scriptId);
    setEditingScriptId(null);
    setVersion((v) => v + 1);
  };

  // ── 新建页：保存剧本 ──
  const openSaveScriptFromDraft = () => {
    setScriptSaveTitle(titleDraft.trim().slice(0, 20));
    setScriptSaveContent(requirementDraft);
    setScriptSaveTags("");
    setScriptSaveOpen(true);
  };
  const saveScriptFromDraft = () => {
    const content = scriptSaveContent.trim();
    if (!content) return;
    createExtraScript({
      title: scriptSaveTitle.trim() || content.slice(0, 12),
      content,
      tags: parseTags(scriptSaveTags),
    });
    setScriptSaveOpen(false);
    setVersion((v) => v + 1);
    setBackupNotice("剧本已保存到剧本馆");
  };

  // ── 备份 / 导出 ──
  const handleExportBackup = async () => {
    if (backupBusy) return;
    setBackupBusy("export");
    setBackupNotice("");
    try {
      const { blob, filename, manifest } = await buildExtraBackupZip();
      await downloadFile(blob, filename);
      setBackupNotice(`已导出备份：${manifest.works} 篇 / ${manifest.chapters} 节 / ${manifest.scripts} 本剧本（${filename}）`);
    } catch (err) {
      setBackupNotice(`导出失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBackupBusy(null);
    }
  };

  const handleImportFile = async (file: File | undefined) => {
    if (!file) return;
    setBackupBusy("import");
    setBackupNotice("");
    try {
      const parsed = await readExtraBackupFile(file);
      setImportPreview({ ...parsed, fileName: file.name });
    } catch (err) {
      setBackupNotice(`读取失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBackupBusy(null);
    }
  };

  const handleConfirmImport = (overwrite: boolean) => {
    if (!importPreview) return;
    const result = importExtraLibrary(importPreview.snapshot, { overwrite });
    setImportPreview(null);
    setVersion((v) => v + 1);
    setBackupNotice(
      overwrite
        ? `已清空并恢复：${result.works} 篇 / ${result.chapters} 节 / ${result.scripts} 本剧本`
        : `合并导入：新增 ${result.works} 篇 / ${result.chapters} 节 / ${result.scripts} 本剧本`
    );
  };

  const handleExportCategory = async (category: string) => {
    if (backupBusy) return;
    setBackupBusy(`cat:${category}`);
    setBackupNotice("");
    try {
      const { html, filename, count } = buildCategoryReadingHtml(works, category, characterName);
      await downloadFile(new Blob([html], { type: "text/html;charset=utf-8" }), filename);
      setBackupNotice(`已导出 ${category === "all" ? "全部番外" : category}：${count} 篇（${filename}）`);
    } catch (err) {
      setBackupNotice(`导出失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBackupBusy(null);
    }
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

  const confirmSheet = confirmAction ? (
    <div className="extra-sheet-overlay" style={{ zIndex: 90 }} onClick={() => setConfirmAction(null)}>
      <div className="extra-sheet" onClick={(event) => event.stopPropagation()}>
        <div className="extra-sheet-head">
          <span>{confirmAction.title}</span>
          <button type="button" className="extra-icon-btn" onClick={() => setConfirmAction(null)} aria-label="关闭">
            <X size={17} />
          </button>
        </div>
        <div className="extra-sheet-body">
          {confirmAction.message ? (
            <div className="extra-hint-text" style={{ whiteSpace: "pre-wrap", lineHeight: 1.7 }}>{confirmAction.message}</div>
          ) : null}
          <div className="extra-sheet-actions">
            <button type="button" className="extra-filter-chip" onClick={() => setConfirmAction(null)}>取消</button>
            <button
              type="button"
              className="extra-danger-btn"
              onClick={() => {
                const run = confirmAction.onConfirm;
                setConfirmAction(null);
                run();
              }}
            >
              {confirmAction.confirmLabel || "确认删除"}
            </button>
          </div>
        </div>
      </div>
    </div>
  ) : null;

  // ── 首页：番外列表（搜索 / 分类 / 收藏）──
  if (view === "home") {
    return (
      <div className="extra-app-shell">
        {header("番外小剧场", onClose, (
          <div className="extra-header-actions">
            <button
              type="button"
              className="extra-icon-btn"
              onClick={() => { setBackupNotice(""); setView("backup"); }}
              aria-label="备份与导出"
            >
              <Archive size={17} />
            </button>
            <button
              type="button"
              className="extra-icon-btn"
              onClick={() => setView("scripts")}
              aria-label="剧本馆"
            >
              <BookOpen size={17} />
            </button>
            <button
              type="button"
              className="extra-icon-btn extra-icon-btn-primary"
              onClick={() => { setError(""); setView("new"); }}
              aria-label="新建番外"
            >
              <Plus size={18} />
            </button>
          </div>
        ))}

        <div className="extra-body">
          <div className="extra-search-wrap">
            <Search size={16} className="extra-search-icon" />
            <input
              type="search"
              className="extra-input extra-search-input"
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              placeholder="搜番外标题、分类、标签或正文…"
            />
          </div>

          {(categories.length > 0 || works.some((work) => work.favorite)) ? (
            <div className="extra-chip-row">
              <button
                type="button"
                className="extra-filter-chip"
                data-active={workFilter === "all" ? "true" : undefined}
                onClick={() => setWorkFilter("all")}
              >
                全部
              </button>
              <button
                type="button"
                className="extra-filter-chip"
                data-active={workFilter === "fav" ? "true" : undefined}
                onClick={() => setWorkFilter("fav")}
              >
                ★ 收藏
              </button>
              {categories.map((category) => (
                <button
                  key={category}
                  type="button"
                  className="extra-filter-chip"
                  data-active={workFilter === category ? "true" : undefined}
                  onClick={() => setWorkFilter(category)}
                >
                  {category}
                </button>
              ))}
            </div>
          ) : null}

          {filteredWorks.length === 0 ? (
            <div className="extra-empty">
              <BookOpen size={30} opacity={0.4} />
              <div className="extra-empty-title">{works.length === 0 ? "还没有番外" : "没搜到相关的番外"}</div>
              <div className="extra-empty-desc">
                {works.length === 0 ? "点右上角 ＋ 新建一篇，选好角色、预设和世界书，就能开写。" : "换个关键词或者筛选试试。"}
              </div>
            </div>
          ) : (
            filteredWorks.map((work) => {
              const workChapters = loadExtraChapters(work.id);
              const last = workChapters[workChapters.length - 1];
              const snippet = last ? last.content.replace(/\s+/g, " ").slice(0, 50) : "还没有内容";
              return (
                <div key={work.id} className="extra-work-card">
                  <button type="button" className="extra-work-main" onClick={() => openWork(work.id)}>
                    <div className="extra-work-title">
                      {work.favorite ? <Star size={13} className="extra-star-on" /> : null}
                      {work.title}
                    </div>
                    <div className="extra-work-meta">
                      {characterName(work.characterId)} · {workChapters.length} 节 · {formatWhen(work.updatedAt)}
                      {work.category ? ` · ${work.category}` : ""}
                    </div>
                    <div className="extra-work-snippet">{snippet}</div>
                    {(work.tags || []).length > 0 ? (
                      <div className="extra-tag-row">
                        {(work.tags || []).map((tag) => (
                          <span key={tag} className="extra-tag">#{tag}</span>
                        ))}
                      </div>
                    ) : null}
                  </button>
                  <div className="extra-work-actions">
                    <button
                      type="button"
                      className="extra-work-act"
                      aria-label="编辑信息"
                      onClick={() => openEditWork(work)}
                    >
                      <Pencil size={14} />
                    </button>
                    <button
                      type="button"
                      className="extra-work-act"
                      aria-label="删除这篇番外"
                      onClick={() => setConfirmAction({
                        title: "删除这篇番外？",
                        message: `《${work.title}》和它的 ${workChapters.length} 节内容都会被删掉，删了就找不回来了。`,
                        confirmLabel: "删除这篇",
                        onConfirm: () => handleDeleteWork(work.id),
                      })}
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
        {confirmSheet}
      </div>
    );
  }

  // ── 剧本馆 ──
  if (view === "scripts") {
    return (
      <div className="extra-app-shell">
        {header("剧本馆", () => setView("home"), (
          <button type="button" className="extra-icon-btn extra-icon-btn-primary" onClick={openNewScript} aria-label="新建剧本">
            <Plus size={18} />
          </button>
        ))}
        <div className="extra-body">
          <div className="extra-search-wrap">
            <Search size={16} className="extra-search-icon" />
            <input
              type="search"
              className="extra-input extra-search-input"
              value={scriptQuery}
              onChange={(event) => setScriptQuery(event.target.value)}
              placeholder="搜剧本标题、标签或内容…"
            />
          </div>
          {scriptTagList.length > 0 ? (
            <div className="extra-chip-row">
              <button
                type="button"
                className="extra-filter-chip"
                data-active={scriptTagFilter === "" ? "true" : undefined}
                onClick={() => setScriptTagFilter("")}
              >
                全部
              </button>
              {scriptTagList.map((tag) => (
                <button
                  key={tag}
                  type="button"
                  className="extra-filter-chip"
                  data-active={scriptTagFilter === tag ? "true" : undefined}
                  onClick={() => setScriptTagFilter(tag)}
                >
                  #{tag}
                </button>
              ))}
            </div>
          ) : null}

          {filteredScripts.length === 0 ? (
            <div className="extra-empty">
              <BookOpen size={30} opacity={0.4} />
              <div className="extra-empty-title">{scripts.length === 0 ? "剧本馆还是空的" : "没搜到相关剧本"}</div>
              <div className="extra-empty-desc">剧本是能反复套用的番外指令：写好一段，下次写番外时一点就填进去。</div>
            </div>
          ) : (
            filteredScripts.map((script) => (
              <button key={script.id} type="button" className="extra-script-card" onClick={() => openEditScript(script)}>
                <div className="extra-script-title">{script.title}</div>
                <div className="extra-script-preview">{script.content.replace(/\s+/g, " ").slice(0, 80)}</div>
                {(script.tags || []).length > 0 ? (
                  <div className="extra-tag-row">
                    {(script.tags || []).map((tag) => (
                      <span key={tag} className="extra-tag">#{tag}</span>
                    ))}
                  </div>
                ) : null}
              </button>
            ))
          )}
        </div>

        {editingScriptId ? (
          <div className="extra-sheet-overlay" onClick={() => setEditingScriptId(null)}>
            <div className="extra-sheet" onClick={(event) => event.stopPropagation()}>
              <div className="extra-sheet-head">
                <span>{editingScriptId === "__new__" ? "新建剧本" : "编辑剧本"}</span>
                <button type="button" className="extra-icon-btn" onClick={() => setEditingScriptId(null)} aria-label="关闭">
                  <X size={17} />
                </button>
              </div>
              <div className="extra-sheet-body">
                <div className="extra-field-label">标题</div>
                <input className="extra-input" value={scriptTitle} onChange={(event) => setScriptTitle(event.target.value)} placeholder="比如：雨夜重逢·破镜重圆" />
                <div className="extra-field-label">内容（写番外时会被填进要求里）</div>
                <textarea
                  className="extra-textarea"
                  rows={8}
                  value={scriptContent}
                  onChange={(event) => setScriptContent(event.target.value)}
                  placeholder="写下这一本剧本的完整指令…"
                />
                <div className="extra-field-label">标签（用逗号隔开）</div>
                <input className="extra-input" value={scriptTags} onChange={(event) => setScriptTags(event.target.value)} placeholder="比如：现代，甜，重逢" />
                <div className="extra-sheet-actions">
                  {editingScriptId !== "__new__" ? (
                    <button type="button" className="extra-danger-btn" onClick={() => setConfirmAction({
                      title: "删除这本剧本？",
                      message: `《${scriptTitle || "未命名剧本"}》删掉就找不回来了。`,
                      confirmLabel: "删除剧本",
                      onConfirm: () => removeScript(editingScriptId),
                    })}>
                      删除
                    </button>
                  ) : null}
                  <button type="button" className="extra-primary-btn extra-sheet-confirm" onClick={saveScript}>
                    保存剧本
                  </button>
                </div>
              </div>
            </div>
          </div>
        ) : null}
        {confirmSheet}
      </div>
    );
  }

  // ── 新建番外 ──
  if (view === "new") {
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

              <div className="extra-field-label extra-field-label-row">
                <span>第一句番外要求</span>
                <button type="button" className="extra-link-btn" onClick={openSaveScriptFromDraft}>保存为剧本</button>
              </div>
              <textarea
                className="extra-textarea"
                rows={3}
                value={requirementDraft}
                placeholder="比如：雨夜，他没打伞，在楼下等我下班。"
                onChange={(event) => setRequirementDraft(event.target.value)}
              />
              {backupNotice ? <div className="extra-hint-text">{backupNotice}</div> : null}

              <div className="extra-field-label">生成模式</div>
              <div className="extra-mode-row">
                <button
                  type="button"
                  className="extra-mode-chip"
                  data-active={newMode === "prose" ? "true" : undefined}
                  onClick={() => setNewMode("prose")}
                >
                  正文（纯文字）
                </button>
                <button
                  type="button"
                  className="extra-mode-chip"
                  data-active={newMode === "html" ? "true" : undefined}
                  onClick={() => setNewMode("html")}
                >
                  HTML 作品（可交互页面）
                </button>
              </div>
              {newMode === "html" ? (
                <div className="extra-hint-text">HTML 模式会直接生成一个能点的网页（视觉小说 / 小游戏那种），不走字数补写。</div>
              ) : null}

              <div className="extra-field-label">字数档</div>
              {newMode === "html" ? (
                <div className="extra-hint-text">HTML 作品不用选字数档。</div>
              ) : (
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
              )}

              <label className="extra-switch-row">
                <input type="checkbox" checked={autoTopUp} onChange={(event) => setAutoTopUp(event.target.checked)} />
                <span>字数不够时自动补写（最多补 2 次）</span>
              </label>
              <label className="extra-switch-row">
                <input type="checkbox" checked={memoryEnabled} onChange={(event) => setMemoryEnabled(event.target.checked)} />
                <span>带上 float 的记忆（核心 + 长期 + 短期事件）</span>
              </label>

              <div className="extra-field-label">预设（默认跟随角色绑定）</div>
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
                <option value="">跟随角色绑定（角色自己的预设）</option>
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
                    {showPresetEntries ? "收起预设条目" : "挑选预设条目（默认按预设原样）"}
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
                  跟随角色绑定
                </button>
                <button
                  type="button"
                  className="extra-mode-chip"
                  data-active={worldBookMode === "custom" ? "true" : undefined}
                  onClick={() => {
                    setWorldBookMode("custom");
                    setWbDraft(worldBookIds);
                    setWbModalOpen(true);
                  }}
                >
                  自己选（{worldBookIds.length} 本）
                </button>
              </div>
              {worldBookMode === "follow" ? (
                <div className="extra-hint-text">
                  用 {characterName(characterId)} 这个角色绑定的世界书（设置 → 绑定管理 里角色默认/全局默认）。
                </div>
              ) : (
                <button type="button" className="extra-select-book-btn" onClick={() => { setWbDraft(worldBookIds); setWbModalOpen(true); }}>
                  <span>已选 {worldBookIds.length} 本世界书</span>
                  <span className="extra-select-book-btn-hint">点这里选择 / 修改</span>
                </button>
              )}

              <div className="extra-field-label">API（默认跟随角色绑定）</div>
              <select className="extra-select" value={apiConfigId} onChange={(event) => setApiConfigId(event.target.value)}>
                <option value="">跟随角色绑定</option>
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

        {wbModalOpen ? (
          <div className="extra-sheet-overlay" onClick={() => setWbModalOpen(false)}>
            <div className="extra-sheet" onClick={(event) => event.stopPropagation()}>
              <div className="extra-sheet-head">
                <span>选择世界书（可多选）</span>
                <button type="button" className="extra-icon-btn" onClick={() => setWbModalOpen(false)} aria-label="关闭">
                  <X size={17} />
                </button>
              </div>
              <div className="extra-sheet-tools">
                <button
                  type="button"
                  className="extra-filter-chip"
                  onClick={() => setWbDraft(worldBooks.map((book) => book.id))}
                >
                  全选
                </button>
                <button type="button" className="extra-filter-chip" onClick={() => setWbDraft([])}>
                  清空
                </button>
              </div>
              <div className="extra-sheet-body extra-wb-list">
                {worldBooks.length === 0 ? (
                  <div className="extra-hint-text">还没有世界书。</div>
                ) : worldBooks.map((book) => {
                  const checked = wbDraft.includes(book.id);
                  return (
                    <button
                      key={book.id}
                      type="button"
                      className="extra-wb-row"
                      data-active={checked ? "true" : undefined}
                      onClick={() => setWbDraft((prev) => checked ? prev.filter((id) => id !== book.id) : [...prev, book.id])}
                    >
                      <span className="extra-wb-check">{checked ? <Check size={15} /> : null}</span>
                      <span className="extra-wb-name">{book.name}</span>
                      <span className="extra-wb-count">{book.entryCount} 条</span>
                    </button>
                  );
                })}
              </div>
              <div className="extra-sheet-foot">
                <button
                  type="button"
                  className="extra-primary-btn extra-sheet-confirm"
                  onClick={() => {
                    setWorldBookIds(wbDraft);
                    setWorldBookMode("custom");
                    setWbModalOpen(false);
                  }}
                >
                  确定（已选 {wbDraft.length} 本）
                </button>
              </div>
            </div>
          </div>
        ) : null}

        {scriptSaveOpen ? (
          <div className="extra-sheet-overlay" onClick={() => setScriptSaveOpen(false)}>
            <div className="extra-sheet" onClick={(event) => event.stopPropagation()}>
              <div className="extra-sheet-head">
                <span>保存为剧本</span>
                <button type="button" className="extra-icon-btn" onClick={() => setScriptSaveOpen(false)} aria-label="关闭">
                  <X size={17} />
                </button>
              </div>
              <div className="extra-sheet-body">
                <div className="extra-field-label">剧本名字</div>
                <input
                  className="extra-input"
                  value={scriptSaveTitle}
                  maxLength={40}
                  onChange={(event) => setScriptSaveTitle(event.target.value)}
                  placeholder="比如：雨夜重逢·破镜重圆"
                />
                <div className="extra-field-label">剧本内容（会被填进番外要求里）</div>
                <textarea
                  className="extra-textarea"
                  rows={6}
                  value={scriptSaveContent}
                  onChange={(event) => setScriptSaveContent(event.target.value)}
                  placeholder="写这一段完整的番外要求…"
                />
                <div className="extra-field-label">标签（用逗号隔开，可不填）</div>
                <input
                  className="extra-input"
                  value={scriptSaveTags}
                  onChange={(event) => setScriptSaveTags(event.target.value)}
                  placeholder="比如：现代，甜，重逢"
                />
                <div className="extra-sheet-actions">
                  <button type="button" className="extra-primary-btn extra-sheet-confirm" onClick={saveScriptFromDraft}>
                    保存剧本
                  </button>
                </div>
              </div>
            </div>
          </div>
        ) : null}
      </div>
    );
  }

  // ── 备份与导出 ──
  if (view === "backup") {
    const categoryList = ["all", ...categories];
    return (
      <div className="extra-app-shell">
        {header("备份与导出", () => setView("home"))}
        <div className="extra-body">
          <div className="extra-meta-card">
            <div className="extra-meta-title">完整备份（ZIP）</div>
            <div className="extra-meta-sub">
              把全部番外、章节和剧本打包成一个 zip；换设备 / 换 float 时用下面「导入备份」恢复。
            </div>
          </div>
          <button
            type="button"
            className="extra-primary-btn"
            onClick={() => void handleExportBackup()}
            disabled={Boolean(backupBusy)}
          >
            {backupBusy === "export" ? "正在打包…" : "导出全部备份（ZIP）"}
          </button>
          <button
            type="button"
            className="extra-select-book-btn"
            onClick={() => importInputRef.current?.click()}
            disabled={Boolean(backupBusy)}
          >
            <span>{backupBusy === "import" ? "正在读取…" : "导入备份…"}</span>
            <span className="extra-select-book-btn-hint">选 zip / json 备份文件</span>
          </button>
          <input
            ref={importInputRef}
            type="file"
            accept=".zip,.json,application/zip,application/json"
            style={{ display: "none" }}
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              void handleImportFile(file);
            }}
          />

          <div className="extra-meta-card" style={{ marginTop: 8 }}>
            <div className="extra-meta-title">按分类导出阅读文件（HTML）</div>
            <div className="extra-meta-sub">导出一份可以离线看的 HTML 合集，按分类分开。</div>
          </div>
          {categoryList.map((category) => {
            const label = category === "all" ? "全部番外" : category;
            const count = category === "all" ? works.length : works.filter((work) => (work.category || "") === category).length;
            return (
              <div key={category} className="extra-export-row">
                <div className="extra-export-info">
                  <div className="extra-export-name">{label}</div>
                  <div className="extra-export-count">{count} 篇</div>
                </div>
                <button
                  type="button"
                  className="extra-export-btn"
                  disabled={Boolean(backupBusy) || count === 0}
                  onClick={() => void handleExportCategory(category)}
                >
                  {backupBusy === `cat:${category}` ? "导出中…" : "导出 HTML"}
                </button>
              </div>
            );
          })}

          {backupNotice ? <div className="extra-hint-text" style={{ whiteSpace: "pre-wrap" }}>{backupNotice}</div> : null}
        </div>

        {importPreview ? (
          <div className="extra-sheet-overlay" onClick={() => setImportPreview(null)}>
            <div className="extra-sheet" onClick={(event) => event.stopPropagation()}>
              <div className="extra-sheet-head">
                <span>导入备份</span>
                <button type="button" className="extra-icon-btn" onClick={() => setImportPreview(null)} aria-label="关闭">
                  <X size={17} />
                </button>
              </div>
              <div className="extra-sheet-body">
                <div className="extra-hint-text">{importPreview.fileName}</div>
                <div className="extra-meta-sub">
                  备份里有：{importPreview.manifest?.works ?? (importPreview.snapshot.works || []).length} 篇番外 ·{" "}
                  {importPreview.manifest?.chapters ?? (importPreview.snapshot.chapters || []).length} 节 ·{" "}
                  {importPreview.manifest?.scripts ?? (importPreview.snapshot.scripts || []).length} 本剧本
                  {importPreview.manifest?.exportedAt ? ` · 导出于 ${formatWhen(importPreview.manifest.exportedAt)}` : ""}
                </div>
                <div className="extra-sheet-actions">
                  <button type="button" className="extra-filter-chip" onClick={() => setImportPreview(null)}>取消</button>
                  <button type="button" className="extra-filter-chip" onClick={() => handleConfirmImport(false)}>合并导入</button>
                  <button type="button" className="extra-primary-btn extra-sheet-confirm" onClick={() => handleConfirmImport(true)}>
                    清空后恢复
                  </button>
                </div>
              </div>
            </div>
          </div>
        ) : null}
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
  const activeTheme = getExtraTheme(activeWork.theme);
  const resolvedContext = describeExtraContext(activeWork);
  const themedShellStyle = {
    "--c-page-body-bg": activeTheme.bg,
    "--c-panel": activeTheme.panel,
    "--c-card": activeTheme.panel,
    "--c-header-bg": activeTheme.panel,
    "--c-text-title": activeTheme.text,
    "--c-text": activeTheme.sub,
    "--c-card-border": activeTheme.border,
    "--c-input": activeTheme.bg,
  } as React.CSSProperties;

  return (
    <div className="extra-app-shell" style={themedShellStyle}>
      {header(
        activeWork.title,
        () => { setView("home"); setError(""); },
        <div className="extra-header-actions">
          <button type="button" className="extra-icon-btn" onClick={() => setThemeOpen(true)} aria-label="美化主题">
            <Palette size={16} />
          </button>
          <button type="button" className="extra-icon-btn" onClick={() => toggleWorkFavorite(activeWork)} aria-label="收藏这篇">
            <Star size={16} className={activeWork.favorite ? "extra-star-on" : undefined} />
          </button>
          <button type="button" className="extra-icon-btn" onClick={() => openEditWork(activeWork)} aria-label="编辑这篇的信息">
            <Pencil size={16} />
          </button>
        </div>
      )}
      <div
        className="extra-body"
        ref={scrollRef}
        onScroll={(event) => {
          const node = event.currentTarget;
          const atBottom = node.scrollHeight - node.scrollTop - node.clientHeight < 80;
          setBodyAtBottom((prev) => (prev === atBottom ? prev : atBottom));
        }}
      >
        <div className="extra-meta-card">
          <div className="extra-meta-title">
            {characterName(activeWork.characterId)} · {activeTier.label}
          </div>
          <div className="extra-meta-sub">
            {chapters.length} 节 · 共 {totalChars} 字
            {activeWork.mode === "html" ? " · HTML 作品" : ""}
            {activeWork.mode !== "html" && activeWork.config.autoTopUp ? " · 自动补足" : ""}
            {activeWork.config.memoryEnabled ? " · 带记忆" : ""}
            {(activeWork.summaries || []).length > 0 ? ` · 摘要 ${(activeWork.summaries || []).length} 条` : ""}
            {activeWork.category ? ` · ${activeWork.category}` : ""}
          </div>
          <div className="extra-hint-text" style={{ marginTop: 4 }}>
            实际使用：预设「{resolvedContext.presetName}」({resolvedContext.promptEnabledCount} 条提示词) · 世界书 {resolvedContext.worldBookCount} 本{resolvedContext.worldBookCount > 0 ? `（${resolvedContext.worldBookNames.slice(0, 2).join("、")}${resolvedContext.worldBookCount > 2 ? "…" : ""}）` : ""} · 角色卡「{resolvedContext.characterName}」({resolvedContext.characterCardChars} 字)
          </div>
          <button
            type="button"
            className="extra-link-btn"
            style={{ marginTop: 4 }}
            onClick={() => openWorkConfigEditor(activeWork)}
          >
            改这篇的设置（预设 / 世界书 / API / 字数档）
          </button>
          {summaryBusy ? <div className="extra-hint-text" style={{ marginTop: 4 }}>{summaryBusy}</div> : null}
          {(activeWork.summaries || []).length > 0 ? (
            <button type="button" className="extra-link-btn" style={{ marginTop: 4 }} onClick={() => setSummaryOpen(true)}>
              查看摘要 / 大总结
            </button>
          ) : null}
          {(activeWork.tags || []).length > 0 ? (
            <div className="extra-tag-row">
              {(activeWork.tags || []).map((tag) => (
                <span key={tag} className="extra-tag">#{tag}</span>
              ))}
            </div>
          ) : null}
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
                onClick={() => setConfirmAction({
                  title: "删除这一节？",
                  message: `第 ${chapter.index} 节的正文（约 ${wordCount(chapter.content)} 字）会被删掉，删了就找不回来了。`,
                  confirmLabel: "删除这一节",
                  onConfirm: () => { deleteExtraChapter(chapter.id); setVersion((v) => v + 1); },
                })}
              >
                <X size={13} />
              </button>
            </div>
            {editingReqChapterId === chapter.id ? (
              <div className="extra-chapter-req extra-chapter-req-edit">
                <textarea
                  className="extra-textarea"
                  rows={4}
                  value={reqEditDraft}
                  placeholder="这一节的要求…"
                  onChange={(event) => setReqEditDraft(event.target.value)}
                />
                <div className="extra-req-edit-actions">
                  <button
                    type="button"
                    className="extra-filter-chip"
                    onClick={() => { setEditingReqChapterId(null); setReqEditDraft(""); }}
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    className="extra-primary-btn extra-req-edit-save"
                    onClick={() => {
                      updateExtraChapter(chapter.id, { requirement: reqEditDraft.trim() });
                      setEditingReqChapterId(null);
                      setReqEditDraft("");
                      setVersion((v) => v + 1);
                    }}
                  >
                    保存
                  </button>
                </div>
              </div>
            ) : chapter.requirement ? (
              <div className="extra-chapter-req">
                <span className="extra-chapter-req-text">要求：{chapter.requirement}</span>
                {!generating ? (
                  <button
                    type="button"
                    className="extra-req-edit-btn"
                    aria-label="编辑这一节的要求"
                    title="编辑这一节的要求"
                    onClick={() => { setEditingReqChapterId(chapter.id); setReqEditDraft(chapter.requirement); }}
                  >
                    <Pencil size={12} />
                  </button>
                ) : null}
              </div>
            ) : null}
            {activeWork.mode === "html" ? (
              <iframe
                className="extra-html-frame"
                title={`第 ${chapter.index} 节`}
                sandbox="allow-scripts"
                srcDoc={chapter.content}
              />
            ) : (
              generating && chapters[chapters.length - 1]?.id === chapter.id && !chapter.content.trim()
                ? <div className="extra-generating"><Loader2 size={15} className="extra-spin" /><span>正在重新生成这一节…</span></div>
                : <div className="extra-chapter-content">{stripThinkForDisplay(chapter.content)}</div>
            )}
          </div>
        ))}

        {generating && pendingRequirement ? (
          <div className="extra-chapter extra-chapter-pending">
            <div className="extra-chapter-req">要求：{pendingRequirement}</div>
          </div>
        ) : null}

        {generating ? (
          <div className="extra-generating">
            <Loader2 size={15} className="extra-spin" />
            <span>正在写这一节…（字数不够会自动补写）</span>
          </div>
        ) : null}

        {error ? <div className="extra-error">{error}</div> : null}
      </div>

      {chapters.length > 0 ? (
        <button
          type="button"
          className="extra-scroll-fab"
          aria-label={bodyAtBottom ? "回到开头" : "跳到最后"}
          onClick={() => {
            const node = scrollRef.current;
            if (!node) return;
            node.scrollTo({ top: bodyAtBottom ? 0 : node.scrollHeight, behavior: "smooth" });
          }}
        >
          {bodyAtBottom ? "↑ 从头看" : "↓ 最新"}
        </button>
      ) : null}

      <div className="extra-composer">
        <div className="extra-composer-main">
          <textarea
            className="extra-textarea extra-composer-input"
            rows={2}
            value={requirement}
            placeholder={chapters.length === 0 ? "这一节想怎么写？" : "续写要求（可不填，直接接着写）"}
            onChange={(event) => setRequirement(event.target.value)}
          />
          <div className="extra-composer-tools">
            <button type="button" className="extra-script-use-btn" onClick={() => { setScriptPickerQuery(""); setScriptPickerOpen(true); }}>
              剧本
            </button>
            {chapters.length > 0 ? (
              <button
                type="button"
                className="extra-script-use-btn"
                disabled={generating}
                onClick={handleRegenerateLast}
              >
                重新生成本节
              </button>
            ) : null}
            <button
              type="button"
              className="extra-script-use-btn extra-expand-btn"
              aria-label="放大输入框"
              title="放大输入框"
              onClick={() => setComposerExpanded(true)}
            >
              <Maximize2 size={13} />
              放大
            </button>
          </div>
        </div>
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

      {/* 输入框放大：整屏写长要求 */}
      {composerExpanded ? (
        <div className="extra-expand-overlay">
          <div className="extra-expand-panel">
            <div className="extra-expand-head">
              <span>{chapters.length === 0 ? "这一节想怎么写？" : "续写要求"}</span>
              <button
                type="button"
                className="extra-icon-btn"
                onClick={() => setComposerExpanded(false)}
                aria-label="收起输入框"
              >
                <Minimize2 size={16} />
              </button>
            </div>
            <textarea
              className="extra-textarea extra-expand-textarea"
              value={requirement}
              placeholder={chapters.length === 0 ? "这一节想怎么写？" : "续写要求（可不填，直接接着写）"}
              onChange={(event) => setRequirement(event.target.value)}
              autoFocus
            />
            <div className="extra-expand-foot">
              <span className="extra-hint-text">{requirement.trim().length} 字</span>
              <button type="button" className="extra-primary-btn extra-expand-done" onClick={() => setComposerExpanded(false)}>
                完成
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* 这篇番外的设置（就地改，不用重新建） */}
      {configEditOpen ? (
        <div className="extra-sheet-overlay" onClick={() => setConfigEditOpen(false)}>
          <div className="extra-sheet" onClick={(event) => event.stopPropagation()}>
            <div className="extra-sheet-head">
              <span>这篇番外的设置</span>
              <button type="button" className="extra-icon-btn" onClick={() => setConfigEditOpen(false)} aria-label="关闭">
                <X size={17} />
              </button>
            </div>
            <div className="extra-sheet-body">
              {activeWork.mode !== "html" ? (
                <>
                  <div className="extra-field-label">字数档</div>
                  <div className="extra-tier-grid">
                    {EXTRA_WORD_TIERS.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        className="extra-tier-chip"
                        data-active={item.id === cfTier ? "true" : undefined}
                        onClick={() => setCfTier(item.id)}
                      >
                        <span className="extra-tier-label">{item.label}</span>
                        <span className="extra-tier-hint">{item.hint}</span>
                      </button>
                    ))}
                  </div>
                  <label className="extra-switch-row">
                    <input type="checkbox" checked={cfAutoTopUp} onChange={(event) => setCfAutoTopUp(event.target.checked)} />
                    <span>字数不够时自动补写（最多补 2 次）</span>
                  </label>
                </>
              ) : null}
              <label className="extra-switch-row">
                <input type="checkbox" checked={cfMemory} onChange={(event) => setCfMemory(event.target.checked)} />
                <span>带上 float 的记忆（核心 + 长期 + 短期事件）</span>
              </label>

              <div className="extra-field-label">预设</div>
              <select className="extra-select" value={cfPresetId} onChange={(event) => setCfPresetId(event.target.value)}>
                <option value="">跟随角色绑定（角色自己的预设）</option>
                {presets.map((preset) => (
                  <option key={preset.id} value={preset.id}>{preset.name}（{preset.promptCount} 条）</option>
                ))}
              </select>

              <div className="extra-field-label">世界书</div>
              <div className="extra-mode-row">
                <button
                  type="button"
                  className="extra-mode-chip"
                  data-active={cfWbMode === "follow" ? "true" : undefined}
                  onClick={() => setCfWbMode("follow")}
                >
                  跟随角色绑定
                </button>
                <button
                  type="button"
                  className="extra-mode-chip"
                  data-active={cfWbMode === "custom" ? "true" : undefined}
                  onClick={() => setCfWbMode("custom")}
                >
                  自己选（{cfWbIds.length} 本）
                </button>
              </div>
              {cfWbMode === "follow" ? (
                <div className="extra-hint-text">用 {characterName(activeWork.characterId)} 绑定的世界书。</div>
              ) : (
                <div className="extra-check-list">
                  {worldBooks.length === 0 ? (
                    <div className="extra-hint-text">还没有世界书。</div>
                  ) : worldBooks.map((book) => {
                    const checked = cfWbIds.includes(book.id);
                    return (
                      <label key={book.id} className="extra-check-row">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(event) => setCfWbIds((prev) => (
                            event.target.checked ? [...prev, book.id] : prev.filter((id) => id !== book.id)
                          ))}
                        />
                        <span>{book.name} · {book.entryCount} 条</span>
                      </label>
                    );
                  })}
                </div>
              )}

              <div className="extra-field-label">API</div>
              <select className="extra-select" value={cfApiId} onChange={(event) => setCfApiId(event.target.value)}>
                <option value="">跟随角色绑定</option>
                {apiOptions.map((api) => (
                  <option key={api.id} value={api.id}>{api.name}{api.model ? ` · ${api.model}` : ""}</option>
                ))}
              </select>

              <div className="extra-sheet-actions">
                <button type="button" className="extra-primary-btn extra-sheet-confirm" onClick={() => saveWorkConfig(activeWork)}>
                  保存设置
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {/* 美化主题 */}
      {themeOpen ? (
        <div className="extra-sheet-overlay" onClick={() => setThemeOpen(false)}>
          <div className="extra-sheet" onClick={(event) => event.stopPropagation()}>
            <div className="extra-sheet-head">
              <span>阅读美化主题</span>
              <button type="button" className="extra-icon-btn" onClick={() => setThemeOpen(false)} aria-label="关闭">
                <X size={17} />
              </button>
            </div>
            <div className="extra-sheet-body">
              {EXTRA_READING_THEMES.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className="extra-wb-row"
                  data-active={(activeWork.theme || "paper") === item.id ? "true" : undefined}
                  onClick={() => {
                    updateExtraWork(activeWork.id, { theme: item.id, updatedAt: activeWork.updatedAt });
                    setThemeOpen(false);
                    setVersion((v) => v + 1);
                  }}
                >
                  <span className="extra-theme-swatch" style={{ background: item.bg, borderColor: item.border }}>
                    <span style={{ background: item.panel, color: item.text }}>Aa</span>
                  </span>
                  <span className="extra-wb-name">{item.label}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      ) : null}

      {/* 摘要 / 大总结 */}
      {summaryOpen ? (
        <div className="extra-sheet-overlay" onClick={() => setSummaryOpen(false)}>
          <div className="extra-sheet" onClick={(event) => event.stopPropagation()}>
            <div className="extra-sheet-head">
              <span>摘要 / 大总结</span>
              <button type="button" className="extra-icon-btn" onClick={() => setSummaryOpen(false)} aria-label="关闭">
                <X size={17} />
              </button>
            </div>
            <div className="extra-sheet-body">
              {[...(activeWork.summaries || [])].sort((a, b) => a.upTo - b.upTo).map((summary) => (
                <div key={summary.id} className="extra-summary-card">
                  <div className="extra-summary-head">
                    {summary.kind === "hundred" ? "百节大总结" : "十节摘要"} · 至第 {summary.upTo} 节
                  </div>
                  <div className="extra-summary-body">{summary.content}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      ) : null}

      {/* 选剧本填入要求 */}
      {scriptPickerOpen ? (
        <div className="extra-sheet-overlay" onClick={() => setScriptPickerOpen(false)}>
          <div className="extra-sheet" onClick={(event) => event.stopPropagation()}>
            <div className="extra-sheet-head">
              <span>选一本剧本</span>
              <button type="button" className="extra-icon-btn" onClick={() => setScriptPickerOpen(false)} aria-label="关闭">
                <X size={17} />
              </button>
            </div>
            <div className="extra-sheet-tools">
              <input
                className="extra-input"
                value={scriptPickerQuery}
                onChange={(event) => setScriptPickerQuery(event.target.value)}
                placeholder="搜剧本…"
              />
            </div>
            <div className="extra-sheet-body extra-wb-list">
              {scripts.filter((script) => {
                const q = scriptPickerQuery.trim().toLowerCase();
                if (!q) return true;
                return script.title.toLowerCase().includes(q) || script.content.toLowerCase().includes(q);
              }).map((script) => (
                <button
                  key={script.id}
                  type="button"
                  className="extra-wb-row"
                  onClick={() => {
                    setRequirement(script.content);
                    setScriptPickerOpen(false);
                  }}
                >
                  <span className="extra-wb-name">{script.title}</span>
                  <span className="extra-wb-count">用</span>
                </button>
              ))}
              {scripts.length === 0 ? <div className="extra-hint-text">还没有剧本，去「剧本馆」新建。</div> : null}
            </div>
          </div>
        </div>
      ) : null}

      {/* 作品信息编辑弹窗 */}
      {editingWorkId ? (
        <div className="extra-sheet-overlay" onClick={() => setEditingWorkId(null)}>
          <div className="extra-sheet" onClick={(event) => event.stopPropagation()}>
            <div className="extra-sheet-head">
              <span>编辑这篇番外</span>
              <button type="button" className="extra-icon-btn" onClick={() => setEditingWorkId(null)} aria-label="关闭">
                <X size={17} />
              </button>
            </div>
            <div className="extra-sheet-body">
              <div className="extra-field-label">标题</div>
              <input className="extra-input" value={editTitle} onChange={(event) => setEditTitle(event.target.value)} />
              <div className="extra-field-label">分类</div>
              <input
                className="extra-input"
                value={editCategory}
                onChange={(event) => setEditCategory(event.target.value)}
                placeholder="比如：现代 / 古风 / 甜虐"
                list="extra-category-options"
              />
              {categories.length > 0 ? (
                <div className="extra-chip-row">
                  {categories.map((category) => (
                    <button
                      key={category}
                      type="button"
                      className="extra-filter-chip"
                      onClick={() => setEditCategory(category)}
                    >
                      {category}
                    </button>
                  ))}
                </div>
              ) : null}
              <div className="extra-field-label">标签（用逗号隔开）</div>
              <input className="extra-input" value={editTags} onChange={(event) => setEditTags(event.target.value)} placeholder="比如：重逢，雨夜" />
              <label className="extra-switch-row">
                <input type="checkbox" checked={editFavorite} onChange={(event) => setEditFavorite(event.target.checked)} />
                <span>收藏这篇（★）</span>
              </label>
              <div className="extra-sheet-actions">
                <button type="button" className="extra-danger-btn" onClick={() => setConfirmAction({
                  title: "删除这篇番外？",
                  message: "整篇番外和它的所有章节都会被删掉，删了就找不回来了。",
                  confirmLabel: "删除这篇",
                  onConfirm: () => handleDeleteWork(editingWorkId),
                })}>
                  删除
                </button>
                <button type="button" className="extra-primary-btn extra-sheet-confirm" onClick={saveEditWork}>
                  保存
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}
      {confirmSheet}
    </div>
  );
}

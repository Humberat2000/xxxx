import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, ChevronDown, Eye, FolderOpen, KeyRound, Pencil, Plus, RefreshCw, RotateCcw, Save, Send, X } from 'lucide-react';
import {
  calculatePromptDiffRatio,
  DEFAULT_AI_FILTER_PROMPT,
  DEFAULT_AI_FILTER_PROMPT_PRESETS,
  DEFAULT_AI_FILTER_TG_GROUP_TEMPLATE,
  LEGACY_ARCHIVE_PRESET_ID,
  LEGACY_ARCHIVE_PRESET_NAME,
  normalizeAiFilterBatchSize,
  normalizeAiFilterMaxImages,
  normalizeAiFilterPrefetchSize,
  renderAiTgGroupTitle,
  sanitizePresetFolderName,
} from '../../ai_model_params';
import type {
  AiFilterCounts,
  AiFilterErrorPolicy,
  AiFilterPromptPreset,
  AiModelParams,
  AiReasoningEffort,
  AiVisionModelCatalogItem,
  SaveOptionsState,
  TgDialogItem,
  TgStatus,
} from '../types/console';
import { CollapsibleBody } from './CollapsibleBody';
import { ModelParamsPopoverButton } from './ModelParamsControl';
import { SelectField } from './SelectField';
import { VisionModelCascadingPicker } from './VisionModelCascadingPicker';

export type PromptEditCommitMode = 'auto' | 'update' | 'create';

interface AiVisionFilterPanelProps {
  saveOpts: SaveOptionsState;
  onUpdateSaveOpts: (patch: Partial<SaveOptionsState>) => void;
  visionModelCatalog?: AiVisionModelCatalogItem[];
  activeModel?: string;
  aiVisionModel?: string;
  aiVisionReasoningEffort?: AiReasoningEffort;
  aiVisionModelParams?: AiModelParams;
  visionModelSaving?: boolean;
  onChangeVisionConfig?: (model: string, effort: AiReasoningEffort) => Promise<void> | void;
  onChangeVisionModelParams?: (patch: Partial<AiModelParams>) => void;
  onCommitVisionModelParams?: (patch: Partial<AiModelParams>) => void;
  onResetVisionModelParams?: () => void;
  onOpenModelSettings?: () => void;
  healthLoaded?: boolean;
  aiRejectedCount?: number;
  aiPassedCount?: number;
  aiFilterCounts?: AiFilterCounts;
  promptCommitMode?: PromptEditCommitMode;
  onChangePromptCommitMode?: (mode: PromptEditCommitMode) => void;
  onEnsurePresetFolder?: (opts: {
    folderName: string;
    oldFolderName?: string;
    presetId?: string;
    presetName?: string;
  }) => Promise<void> | void;
  onOpenAiFilterHistory?: (tab: 'rejected' | 'passed', presetId?: string) => void;
  tgStatus?: TgStatus;
  tgDialogs?: TgDialogItem[];
  tgDialogsLoading?: boolean;
  onRefreshTgDialogs?: () => void;
  onOpenTgLogin?: () => void;
  isActive?: boolean;
}

function syncTextareaHeight(el: HTMLTextAreaElement | null, minH: number, maxH: number): void {
  if (!el || el.offsetParent === null) return;
  el.style.height = 'auto';
  const rawH = el.scrollHeight;
  if (rawH <= 0) return;
  const nextH = Math.min(maxH, Math.max(minH, rawH));
  el.style.height = `${nextH}px`;
  el.style.overflowY = rawH > maxH ? 'auto' : 'hidden';
}

function joinPreviewSubdir(baseDir: string, folderName: string): string {
  const cleanBase = String(baseDir || './downloads').trim().replace(/[\\/]+$/, '');
  const sep = cleanBase.includes('\\') && !cleanBase.includes('/') ? '\\' : '/';
  return `${cleanBase}${sep}${folderName}`;
}

export const AiVisionFilterPanel: React.FC<AiVisionFilterPanelProps> = ({
  saveOpts,
  onUpdateSaveOpts,
  visionModelCatalog = [],
  activeModel = '',
  aiVisionModel = '',
  aiVisionReasoningEffort = 'auto',
  aiVisionModelParams,
  visionModelSaving = false,
  onChangeVisionConfig,
  onChangeVisionModelParams,
  onCommitVisionModelParams,
  onResetVisionModelParams,
  onOpenModelSettings,
  healthLoaded = true,
  aiRejectedCount = 0,
  aiPassedCount = 0,
  aiFilterCounts,
  promptCommitMode = 'auto',
  onChangePromptCommitMode,
  onEnsurePresetFolder,
  onOpenAiFilterHistory,
  tgStatus,
  tgDialogs = [],
  tgDialogsLoading = false,
  onRefreshTgDialogs,
  onOpenTgLogin,
  isActive = true,
}) => {
  const [batchSizeDraft, setBatchSizeDraft] = useState(() => String(saveOpts.aiFilterBatchSize));
  const [prefetchSizeDraft, setPrefetchSizeDraft] = useState(() => String(saveOpts.aiFilterPrefetchSize));
  const [maxImagesDraft, setMaxImagesDraft] = useState(() => String(saveOpts.aiFilterMaxImages));
  const [editingBatchSize, setEditingBatchSize] = useState(false);
  const [editingPrefetchSize, setEditingPrefetchSize] = useState(false);
  const [editingMaxImages, setEditingMaxImages] = useState(false);
  const [addingPreset, setAddingPreset] = useState(false);
  const [presetNameDraft, setPresetNameDraft] = useState('');
  const [presetPromptDraft, setPresetPromptDraft] = useState('');
  const [presetError, setPresetError] = useState('');
  const [renamingPreset, setRenamingPreset] = useState(false);
  const [renameDraft, setRenameDraft] = useState('');
  const [newVariantNameDraft, setNewVariantNameDraft] = useState('');
  const [crossPresetOpen, setCrossPresetOpen] = useState(false);
  const [tgSyncOpen, setTgSyncOpen] = useState(false);
  const [presetStatusHint, setPresetStatusHint] = useState('');
  const promptTextareaRef = useRef<HTMLTextAreaElement>(null);
  const presetPromptRef = useRef<HTMLTextAreaElement>(null);

  useLayoutEffect(() => {
    if (!isActive) return;
    syncTextareaHeight(promptTextareaRef.current, 88, 260);
  }, [saveOpts.aiFilterPrompt, saveOpts.aiFilterEnabled, isActive, addingPreset]);

  useLayoutEffect(() => {
    if (!isActive || !addingPreset) return;
    syncTextareaHeight(presetPromptRef.current, 64, 200);
  }, [presetPromptDraft, addingPreset, isActive]);

  useEffect(() => {
    if (!isActive || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      syncTextareaHeight(promptTextareaRef.current, 88, 260);
      if (addingPreset) {
        syncTextareaHeight(presetPromptRef.current, 64, 200);
      }
    });
    if (promptTextareaRef.current) ro.observe(promptTextareaRef.current);
    if (presetPromptRef.current) ro.observe(presetPromptRef.current);
    return () => ro.disconnect();
  }, [isActive, addingPreset]);

  useEffect(() => {
    if (!editingBatchSize) {
      setBatchSizeDraft(String(saveOpts.aiFilterBatchSize));
    }
  }, [saveOpts.aiFilterBatchSize, editingBatchSize]);

  useEffect(() => {
    if (!editingPrefetchSize) {
      setPrefetchSizeDraft(String(saveOpts.aiFilterPrefetchSize));
    }
  }, [saveOpts.aiFilterPrefetchSize, editingPrefetchSize]);

  useEffect(() => {
    if (!editingMaxImages) {
      setMaxImagesDraft(String(saveOpts.aiFilterMaxImages));
    }
  }, [saveOpts.aiFilterMaxImages, editingMaxImages]);

  const presets = Array.isArray(saveOpts.aiFilterPromptPresets)
    ? saveOpts.aiFilterPromptPresets
    : DEFAULT_AI_FILTER_PROMPT_PRESETS;

  const activePreset = useMemo(() => {
    if (presets.length === 0) return null;
    return (
      presets.find((p) => p.id === saveOpts.aiFilterActivePresetId) ||
      presets.find((p) => p.prompt.trim() === (saveOpts.aiFilterPrompt || '').trim()) ||
      presets[0]
    );
  }, [presets, saveOpts.aiFilterActivePresetId, saveOpts.aiFilterPrompt]);

  const activePresetId = activePreset?.id || '';
  const byPreset = aiFilterCounts?.byPreset || {};
  const activePresetCounts = activePresetId ? byPreset[activePresetId] : undefined;
  const activePassedCount = activePresetCounts?.passed ?? 0;
  const activeRejectedCount = activePresetCounts?.rejected ?? 0;

  const activePresetIsBlank = Boolean(activePreset && !activePreset.prompt.trim());
  const currentPromptTrimmed = (saveOpts.aiFilterPrompt || '').replace(/\r\n/g, '\n').trim();
  const hasUnsavedPromptDiff = Boolean(
    activePreset && currentPromptTrimmed && currentPromptTrimmed !== activePreset.prompt.trim(),
  );

  const promptDiff = useMemo(() => {
    if (!activePreset || !hasUnsavedPromptDiff) return null;
    return calculatePromptDiffRatio(activePreset.prompt, currentPromptTrimmed);
  }, [activePreset, hasUnsavedPromptDiff, currentPromptTrimmed]);

  const effectiveEditAction: 'update' | 'create' =
    promptCommitMode === 'auto'
      ? (activePresetIsBlank ? 'update' : (promptDiff?.suggestedAction ?? 'update'))
      : promptCommitMode;

  useEffect(() => {
    setRenamingPreset(false);
    setNewVariantNameDraft('');
  }, [activePresetId]);

  const otherPresetEntries = useMemo(() => {
    const rows: Array<{ id: string; name: string; passed: number; rejected: number; isLegacy?: boolean }> = [];
    const seen = new Set<string>();
    for (const p of presets) {
      if (p.id === activePresetId) continue;
      seen.add(p.id);
      const cnt = byPreset[p.id];
      rows.push({
        id: p.id,
        name: p.name,
        passed: cnt?.passed ?? 0,
        rejected: cnt?.rejected ?? 0,
      });
    }
    const legacyCnt = byPreset[LEGACY_ARCHIVE_PRESET_ID];
    if (
      !seen.has(LEGACY_ARCHIVE_PRESET_ID) &&
      activePresetId !== LEGACY_ARCHIVE_PRESET_ID &&
      legacyCnt &&
      legacyCnt.passed + legacyCnt.rejected > 0
    ) {
      rows.push({
        id: LEGACY_ARCHIVE_PRESET_ID,
        name: legacyCnt.preset_name || LEGACY_ARCHIVE_PRESET_NAME,
        passed: legacyCnt.passed,
        rejected: legacyCnt.rejected,
        isLegacy: true,
      });
    }
    return rows;
  }, [presets, activePresetId, byPreset]);

  const passedSet = useMemo(
    () => new Set(saveOpts.aiFilterSkipPassedPresetIds || []),
    [saveOpts.aiFilterSkipPassedPresetIds],
  );
  const rejectedSet = useMemo(
    () => new Set(saveOpts.aiFilterSkipRejectedPresetIds || []),
    [saveOpts.aiFilterSkipRejectedPresetIds],
  );

  const extraSelectedCount = useMemo(() => {
    let count = 0;
    for (const row of otherPresetEntries) {
      if (passedSet.has(row.id) || rejectedSet.has(row.id)) count += 1;
    }
    return count;
  }, [otherPresetEntries, passedSet, rejectedSet]);

  const applyDedupIdsUpdate = (nextPassedIds: string[], nextRejectedIds: string[]) => {
    const cleanPassed = Array.from(new Set(nextPassedIds));
    const cleanRejected = Array.from(new Set(nextRejectedIds));
    const nextPresets = activePreset
      ? presets.map((p) =>
          p.id === activePreset.id
            ? {
                ...p,
                skipPassedPresetIds: cleanPassed,
                skipRejectedPresetIds: cleanRejected,
              }
            : p,
        )
      : presets;
    onUpdateSaveOpts({
      aiFilterPromptPresets: nextPresets,
      aiFilterSkipPassedPresetIds: cleanPassed,
      aiFilterSkipRejectedPresetIds: cleanRejected,
      aiFilterSkipPassed: cleanPassed.length > 0,
      aiFilterSkipRejected: cleanRejected.length > 0,
    });
  };

  const togglePresetPassedId = (targetId: string, checked: boolean) => {
    const next = checked
      ? [...(saveOpts.aiFilterSkipPassedPresetIds || []), targetId]
      : (saveOpts.aiFilterSkipPassedPresetIds || []).filter((id) => id !== targetId);
    applyDedupIdsUpdate(next, saveOpts.aiFilterSkipRejectedPresetIds || []);
  };

  const togglePresetRejectedId = (targetId: string, checked: boolean) => {
    const next = checked
      ? [...(saveOpts.aiFilterSkipRejectedPresetIds || []), targetId]
      : (saveOpts.aiFilterSkipRejectedPresetIds || []).filter((id) => id !== targetId);
    applyDedupIdsUpdate(saveOpts.aiFilterSkipPassedPresetIds || [], next);
  };

  const handleToggleEnabled = (nextEnabled: boolean) => {
    onUpdateSaveOpts({ aiFilterEnabled: nextEnabled });
  };

  const handleSelectPreset = (preset: AiFilterPromptPreset) => {
    onChangePromptCommitMode?.('auto');
    setPresetStatusHint('');
    const nextPassed = Array.isArray(preset.skipPassedPresetIds)
      ? preset.skipPassedPresetIds
      : [preset.id];
    const nextRejected = Array.isArray(preset.skipRejectedPresetIds)
      ? preset.skipRejectedPresetIds
      : [preset.id];
    onUpdateSaveOpts({
      aiFilterActivePresetId: preset.id,
      aiFilterPrompt: preset.prompt,
      aiFilterSkipPassedPresetIds: nextPassed,
      aiFilterSkipRejectedPresetIds: nextRejected,
      aiFilterSkipPassed: nextPassed.length > 0,
      aiFilterSkipRejected: nextRejected.length > 0,
    });
  };

  const openAddPreset = () => {
    const basePrompt = saveOpts.aiFilterPrompt.trim();
    setPresetNameDraft('');
    setPresetPromptDraft(basePrompt);
    setPresetError('');
    setAddingPreset(true);
  };

  const createPresetAndFolder = (rawName: string, cleanPrompt: string) => {
    const newId = `preset-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const fallbackTitle =
      cleanPrompt.replace(/\s+/g, ' ').slice(0, 12) + (cleanPrompt.length > 12 ? '…' : '');
    const cleanName = rawName.trim().slice(0, 40) || fallbackTitle || `预设 ${presets.length + 1}`;
    const existingFolders = presets.map((p) => p.folderName || p.name);
    const folderName = sanitizePresetFolderName(cleanName, existingFolders, newId);
    const nextPreset: AiFilterPromptPreset = {
      id: newId,
      name: cleanName,
      prompt: cleanPrompt,
      folderName,
      skipPassedPresetIds: [newId],
      skipRejectedPresetIds: [newId],
    };
    onChangePromptCommitMode?.('auto');
    onUpdateSaveOpts({
      aiFilterPromptPresets: [...presets, nextPreset],
      aiFilterActivePresetId: newId,
      aiFilterPrompt: cleanPrompt,
      aiFilterSkipPassedPresetIds: [newId],
      aiFilterSkipRejectedPresetIds: [newId],
      aiFilterSkipPassed: true,
      aiFilterSkipRejected: true,
    });
    void onEnsurePresetFolder?.({
      folderName,
      presetId: newId,
      presetName: cleanName,
    });
    setPresetStatusHint(`已新建预设「${cleanName}」并创建专属子目录 ${folderName}/`);
  };

  const handleSaveNewPreset = () => {
    const cleanPrompt = presetPromptDraft.replace(/\r\n/g, '\n').trim().slice(0, 4000);
    if (!cleanPrompt) {
      setPresetError('请输入预设提示词内容');
      return;
    }
    createPresetAndFolder(presetNameDraft, cleanPrompt);
    setAddingPreset(false);
    setPresetNameDraft('');
    setPresetPromptDraft('');
    setPresetError('');
  };

  const handleCommitPromptEdit = () => {
    if (!activePreset || !currentPromptTrimmed) return;
    if (effectiveEditAction === 'create') {
      createPresetAndFolder(newVariantNameDraft, currentPromptTrimmed);
      setNewVariantNameDraft('');
      return;
    }
    const nextPresets = presets.map((p) =>
      p.id === activePreset.id ? { ...p, prompt: currentPromptTrimmed } : p,
    );
    onChangePromptCommitMode?.('auto');
    onUpdateSaveOpts({
      aiFilterPromptPresets: nextPresets,
      aiFilterPrompt: currentPromptTrimmed,
    });
    setPresetStatusHint(`已更新预设「${activePreset.name}」的提示词（保留原有通过/淘汰库与文件夹）`);
  };

  const handleConfirmRename = () => {
    if (!activePreset) return;
    const trimmed = renameDraft.trim().slice(0, 40);
    if (!trimmed) {
      setRenamingPreset(false);
      return;
    }
    const otherFolders = presets
      .filter((p) => p.id !== activePreset.id)
      .map((p) => p.folderName || p.name);
    const oldFolder = activePreset.folderName || sanitizePresetFolderName(activePreset.name, [], activePreset.id);
    const nextFolder = sanitizePresetFolderName(trimmed, otherFolders, activePreset.id);
    const nextPresets = presets.map((p) =>
      p.id === activePreset.id ? { ...p, name: trimmed, folderName: nextFolder } : p,
    );
    onUpdateSaveOpts({ aiFilterPromptPresets: nextPresets });
    void onEnsurePresetFolder?.({
      folderName: nextFolder,
      oldFolderName: oldFolder,
      presetId: activePreset.id,
      presetName: trimmed,
    });
    setRenamingPreset(false);
    setPresetStatusHint(`已重命名预设为「${trimmed}」，子目录已同步为 ${nextFolder}/`);
  };

  const handleDeletePreset = (id: string) => {
    const next = presets.filter((item) => item.id !== id);
    const deletingActive = activePresetId === id;
    if (deletingActive) {
      const nextActive = next[0] || null;
      onChangePromptCommitMode?.('auto');
      const nextPassed = nextActive?.skipPassedPresetIds ?? (nextActive ? [nextActive.id] : []);
      const nextRejected = nextActive?.skipRejectedPresetIds ?? (nextActive ? [nextActive.id] : []);
      onUpdateSaveOpts({
        aiFilterPromptPresets: next,
        aiFilterActivePresetId: nextActive?.id || '',
        aiFilterPrompt: nextActive?.prompt ?? '',
        aiFilterSkipPassedPresetIds: nextPassed,
        aiFilterSkipRejectedPresetIds: nextRejected,
        aiFilterSkipPassed: nextPassed.length > 0,
        aiFilterSkipRejected: nextRejected.length > 0,
      });
    } else {
      onUpdateSaveOpts({ aiFilterPromptPresets: next });
    }
    setPresetStatusHint('已删除该预设入口，原文件夹和历史图片均已保留。');
  };

  const handleRestoreDefaultPresets = () => {
    const defaults = DEFAULT_AI_FILTER_PROMPT_PRESETS.map((item) => ({
      ...item,
      skipPassedPresetIds: [...(item.skipPassedPresetIds || [item.id])],
      skipRejectedPresetIds: [...(item.skipRejectedPresetIds || [item.id])],
    }));
    const first = defaults[0];
    onChangePromptCommitMode?.('auto');
    onUpdateSaveOpts({
      aiFilterPromptPresets: defaults,
      aiFilterActivePresetId: first?.id || '',
      aiFilterPrompt: first?.prompt || DEFAULT_AI_FILTER_PROMPT,
      aiFilterSkipPassedPresetIds: first ? [first.id] : [],
      aiFilterSkipRejectedPresetIds: first ? [first.id] : [],
      aiFilterSkipPassed: true,
      aiFilterSkipRejected: true,
    });
    if (first?.folderName) {
      void onEnsurePresetFolder?.({
        folderName: first.folderName,
        presetId: first.id,
        presetName: first.name,
      });
    }
  };

  const activeFolderName =
    activePreset?.folderName ||
    (activePreset ? sanitizePresetFolderName(activePreset.name, [], activePreset.id) : '默认_AI筛选');
  const activeSubdirPreview = joinPreviewSubdir(saveOpts.outputDir, activeFolderName);

  const isActivePassedChecked = activePresetId
    ? passedSet.has(activePresetId)
    : saveOpts.aiFilterSkipPassed;
  const isActiveRejectedChecked = activePresetId
    ? rejectedSet.has(activePresetId)
    : saveOpts.aiFilterSkipRejected;

  return (
    <section
      id="ai-vision-section"
      className="p-5 sm:p-6 lg:p-7 space-y-6"
    >
      {/* Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[var(--ui-border)]">
        <div className="min-w-0 flex flex-wrap items-center gap-2.5">
          <h2 className="text-xl font-semibold tracking-tight text-[var(--ui-text)] shrink-0">
            AI 识图
          </h2>
        </div>

        {/* Always-accessible Right Controls */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            id="btn-open-ai-rejected"
            type="button"
            onClick={() => onOpenAiFilterHistory?.('rejected', 'all')}
            className="ui-btn-tactile ui-btn-secondary inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg text-xs text-[var(--ui-text-secondary)] hover:text-[var(--ui-text)] cursor-pointer whitespace-nowrap shrink-0"
          >
            <span>淘汰库</span>
            <span className="font-mono tabular-nums text-[var(--ui-text)] font-medium">
              {aiRejectedCount}
            </span>
          </button>

          <button
            id="btn-open-ai-passed"
            type="button"
            onClick={() => onOpenAiFilterHistory?.('passed', 'all')}
            className="ui-btn-tactile ui-btn-secondary inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg text-xs text-[var(--ui-text-secondary)] hover:text-[var(--ui-text)] cursor-pointer whitespace-nowrap shrink-0"
          >
            <span>通过库</span>
            <span className="font-mono tabular-nums text-[var(--ui-text)] font-medium">
              {aiPassedCount}
            </span>
          </button>

          <button
            id="opt-ai-filter-enabled"
            type="button"
            role="switch"
            aria-checked={saveOpts.aiFilterEnabled}
            onClick={() => handleToggleEnabled(!saveOpts.aiFilterEnabled)}
            className={`ui-btn-tactile inline-flex items-center gap-2 h-8 pl-2 pr-2.5 rounded-lg border text-xs font-medium cursor-pointer whitespace-nowrap shrink-0 ${
              saveOpts.aiFilterEnabled
                ? 'border-emerald-600/35 dark:border-emerald-500/40 bg-emerald-500/10 text-[var(--ui-success)]'
                : 'border-[var(--ui-border)] bg-[var(--ui-rail)] text-[var(--ui-text-secondary)] hover:border-[var(--ui-border-strong)]'
            }`}
          >
            <span
              className={`relative inline-flex w-7 h-4 rounded-full transition-colors duration-150 ${
                saveOpts.aiFilterEnabled
                  ? 'bg-[var(--ui-success)]'
                  : 'bg-[var(--studio-track-bg)]'
              }`}
              aria-hidden="true"
            >
              <span
                className={`absolute top-0.5 left-0.5 w-3 h-3 rounded-full bg-white shadow-2xs transition-transform duration-150 ease-[cubic-bezier(0.34,1.56,0.64,1)] ${
                  saveOpts.aiFilterEnabled ? 'translate-x-3' : 'translate-x-0'
                }`}
              />
            </span>
            <span>{saveOpts.aiFilterEnabled ? '已开启' : '未开启'}</span>
          </button>
        </div>
      </div>

      {/* Studio Configuration Body */}
      <div className="space-y-5 text-xs">
        {healthLoaded && !visionModelCatalog.some((it) => it.bound && it.available) && (
          <div className="rounded-lg border border-amber-300/80 dark:border-amber-700/50 bg-amber-50/75 dark:bg-amber-950/25 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5 text-amber-900 dark:text-amber-200">
            <div className="flex items-center gap-2 min-w-0">
              <AlertTriangle className="w-4 h-4 text-[var(--ui-warning)] shrink-0" />
              <span>尚未检测到已绑定 API Key 的可用识图模型，开启筛选前需先完成模型绑定。</span>
            </div>
            {onOpenModelSettings && (
              <button
                type="button"
                onClick={onOpenModelSettings}
                className="ui-btn-tactile ui-btn-primary inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md font-medium cursor-pointer shrink-0"
              >
                <KeyRound className="w-3.5 h-3.5" />
                <span>去配置 API 与模型</span>
              </button>
            )}
          </div>
        )}

        {saveOpts.aiFilterEnabled && !currentPromptTrimmed && (
          <div className="rounded-lg border border-amber-300/80 dark:border-amber-700/50 bg-amber-50/75 dark:bg-amber-950/25 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5 text-amber-900 dark:text-amber-200">
            <div className="flex items-center gap-2 min-w-0">
              <AlertTriangle className="w-4 h-4 text-[var(--ui-warning)] shrink-0" />
              <span>AI 识图已开启，但筛选提示词为空，任务启动前需先填写保留条件。</span>
            </div>
            <button
              type="button"
              onClick={() => promptTextareaRef.current?.focus()}
              className="ui-btn-tactile ui-btn-secondary h-7 px-2.5 rounded-md font-medium cursor-pointer shrink-0"
            >
              立即填写提示词
            </button>
          </div>
        )}

        {/* Vision Model Selector Bar */}
        {onChangeVisionConfig && aiVisionModelParams && onChangeVisionModelParams && onCommitVisionModelParams && onResetVisionModelParams && (
          <div
            id="ai-vision-model-controls"
            className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-rail)]"
          >
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--ui-text-secondary)] whitespace-nowrap shrink-0">
              <Eye className="w-3.5 h-3.5 text-[var(--ui-text-muted)] shrink-0" />
              <span>识图模型</span>
            </span>

            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <VisionModelCascadingPicker
                mode="vision"
                idPrefix="ai-vision"
                compact
                activeModel={activeModel}
                aiVisionModel={aiVisionModel}
                aiVisionReasoningEffort={aiVisionReasoningEffort}
                catalog={visionModelCatalog}
                saving={visionModelSaving}
                onChangeVisionModel={onChangeVisionConfig}
                onOpenModelSettings={onOpenModelSettings || (() => {})}
              />
              <ModelParamsPopoverButton
                idPrefix="ai-vision"
                scopeLabel="识图模型"
                buttonLabel="参数"
                model={aiVisionModel.trim() || activeModel.trim()}
                value={aiVisionModelParams}
                onChange={onChangeVisionModelParams}
                onCommit={onCommitVisionModelParams}
                onReset={onResetVisionModelParams}
              />
            </div>
          </div>
        )}

        {/* Numeric + Policy Controls Strip */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
          <div>
            <label
              htmlFor="opt-ai-filter-batch-size"
              className="block text-xs font-medium text-[var(--ui-text-secondary)] mb-1.5"
            >
              并发识图数
            </label>
            <input
              id="opt-ai-filter-batch-size"
              type="number"
              min={1}
              max={100}
              step={1}
              value={batchSizeDraft}
              onFocus={() => setEditingBatchSize(true)}
              onChange={(e) => {
                const raw = e.target.value;
                setBatchSizeDraft(raw);
                const trimmed = raw.trim();
                if (/^\d+$/.test(trimmed)) {
                  const parsed = Number(trimmed);
                  if (Number.isFinite(parsed) && parsed >= 1) {
                    onUpdateSaveOpts({ aiFilterBatchSize: normalizeAiFilterBatchSize(parsed) });
                  }
                }
              }}
              onBlur={() => {
                setEditingBatchSize(false);
                const committed = normalizeAiFilterBatchSize(batchSizeDraft);
                onUpdateSaveOpts({ aiFilterBatchSize: committed });
                setBatchSizeDraft(String(committed));
              }}
              title="同时进行的 AI 识图并发数（滑动补位，先完成先处理下一张）"
              className="ui-input-base w-full h-9 px-3 rounded-lg text-xs font-mono tabular-nums"
            />
          </div>

          <div>
            <label
              htmlFor="opt-ai-filter-prefetch-size"
              className="block text-xs font-medium text-[var(--ui-text-secondary)] mb-1.5"
            >
              起筛预拉数
            </label>
            <input
              id="opt-ai-filter-prefetch-size"
              type="number"
              min={1}
              max={500}
              step={1}
              value={prefetchSizeDraft}
              onFocus={() => setEditingPrefetchSize(true)}
              onChange={(e) => {
                const raw = e.target.value;
                setPrefetchSizeDraft(raw);
                const trimmed = raw.trim();
                if (/^\d+$/.test(trimmed)) {
                  const parsed = Number(trimmed);
                  if (Number.isFinite(parsed) && parsed >= 1) {
                    onUpdateSaveOpts({ aiFilterPrefetchSize: normalizeAiFilterPrefetchSize(parsed) });
                  }
                }
              }}
              onBlur={() => {
                setEditingPrefetchSize(false);
                const committed = normalizeAiFilterPrefetchSize(prefetchSizeDraft);
                onUpdateSaveOpts({ aiFilterPrefetchSize: committed });
                setPrefetchSizeDraft(String(committed));
              }}
              title="先拉取到指定数量即刻开筛，后台继续边拉边筛（不足则拉完立刻开筛）"
              className="ui-input-base w-full h-9 px-3 rounded-lg text-xs font-mono tabular-nums"
            />
          </div>

          <div>
            <label
              htmlFor="opt-ai-filter-max-images"
              className="block text-xs font-medium text-[var(--ui-text-secondary)] mb-1.5"
            >
              新增下载上限
            </label>
            <input
              id="opt-ai-filter-max-images"
              type="number"
              min={1}
              step={1}
              value={maxImagesDraft}
              onFocus={() => setEditingMaxImages(true)}
              onChange={(e) => {
                const raw = e.target.value;
                setMaxImagesDraft(raw);
                const trimmed = raw.trim();
                if (/^\d+$/.test(trimmed)) {
                  const parsed = Number(trimmed);
                  if (Number.isFinite(parsed) && parsed >= 1) {
                    onUpdateSaveOpts({ aiFilterMaxImages: normalizeAiFilterMaxImages(parsed) });
                  }
                }
              }}
              onBlur={() => {
                setEditingMaxImages(false);
                const committed = normalizeAiFilterMaxImages(maxImagesDraft);
                onUpdateSaveOpts({ aiFilterMaxImages: committed });
                setMaxImagesDraft(String(committed));
              }}
              title="仅统计实际下载数量，不含跳过与异常"
              className="ui-input-base w-full h-9 px-3 rounded-lg text-xs font-mono tabular-nums"
            />
          </div>

          <div>
            <label
              htmlFor="opt-ai-filter-error-policy"
              className="block text-xs font-medium text-[var(--ui-text-secondary)] mb-1.5"
            >
              异常策略
            </label>
            <SelectField
              id="opt-ai-filter-error-policy"
              value={saveOpts.aiFilterErrorPolicy}
              fullWidth
              textSize="xs"
              onChange={(val) =>
                onUpdateSaveOpts({ aiFilterErrorPolicy: val as AiFilterErrorPolicy })
              }
              options={[
                { value: 'skip', label: '跳过' },
                { value: 'download', label: '仍下载' },
              ]}
            />
          </div>
        </div>

        {/* Presets + Folder Info + Prompt Editor */}
        <div className="space-y-3 pt-4 border-t border-[var(--ui-border)]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label
              htmlFor="opt-ai-filter-prompt"
              className="text-xs font-medium text-[var(--ui-text-secondary)]"
            >
              筛选预设
            </label>
            <div className="flex items-center gap-3">
              <button
                id="btn-add-ai-filter-preset"
                type="button"
                onClick={() => (addingPreset ? setAddingPreset(false) : openAddPreset())}
                className="ui-btn-tactile inline-flex items-center gap-1 text-xs font-medium text-[var(--ui-accent-text)] hover:underline cursor-pointer whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{addingPreset ? '收起' : '新增预设'}</span>
              </button>
              <button
                id="btn-reset-ai-filter-prompt"
                type="button"
                onClick={() => {
                  onChangePromptCommitMode?.('auto');
                  onUpdateSaveOpts({ aiFilterPrompt: '' });
                }}
                className="ui-btn-tactile inline-flex items-center gap-1 text-xs text-[var(--ui-text-muted)] hover:text-[var(--ui-text)] cursor-pointer whitespace-nowrap shrink-0"
              >
                <RotateCcw className="w-3 h-3" />
                <span>清空</span>
              </button>
            </div>
          </div>

          {/* Saved Prompt Presets Bar */}
          <div className="flex flex-wrap items-center gap-1.5">
            {presets.map((preset) => {
              const isActive = preset.id === activePresetId;
              const cnt = byPreset[preset.id];
              const totalRec = cnt ? cnt.passed + cnt.rejected : 0;
              return (
                <div
                  key={preset.id}
                  className={`ui-btn-tactile inline-flex items-center rounded-lg border text-[11px] transition-colors ${
                    isActive
                      ? 'border-[var(--ui-accent-border)] bg-[var(--ui-accent-soft)] text-[var(--ui-accent-text)]'
                      : 'border-[var(--ui-border)] bg-[var(--ui-rail)] text-[var(--ui-text-secondary)] hover:border-[var(--ui-border-strong)] hover:text-[var(--ui-text)]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => handleSelectPreset(preset)}
                    title={`${preset.name}\n子目录: ${preset.folderName || preset.name}\n${preset.prompt}`}
                    className="px-2.5 py-1.5 font-medium cursor-pointer truncate max-w-[200px] whitespace-nowrap"
                  >
                    {preset.name}
                    {totalRec > 0 && (
                      <span className="ml-1 font-mono tabular-nums opacity-70">
                        ({cnt.passed}/{cnt.rejected})
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeletePreset(preset.id)}
                    aria-label={`删除预设 ${preset.name}`}
                    title={`删除预设「${preset.name}」（仅移除入口，不删除已下载图片与文件夹）`}
                    className={`pr-2 pl-0.5 py-1.5 cursor-pointer transition-colors shrink-0 ${
                      isActive
                        ? 'text-[var(--ui-accent-text)] opacity-60 hover:opacity-100 hover:text-[var(--ui-danger)]'
                        : 'text-[var(--ui-text-muted)] hover:text-[var(--ui-danger)]'
                    }`}
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              );
            })}
            {presets.length === 0 && (
              <div className="inline-flex flex-wrap items-center gap-2 text-[11px] text-[var(--ui-text-muted)]">
                <span>暂无筛选预设</span>
                <button
                  type="button"
                  onClick={openAddPreset}
                  className="ui-btn-tactile ui-btn-secondary inline-flex items-center gap-1 px-2 py-0.5 rounded cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Plus className="w-3 h-3" />
                  <span>新建预设</span>
                </button>
                <button
                  type="button"
                  onClick={handleRestoreDefaultPresets}
                  className="text-[var(--ui-text-secondary)] hover:text-[var(--ui-text)] underline underline-offset-2 cursor-pointer whitespace-nowrap shrink-0"
                >
                  恢复默认预设
                </button>
              </div>
            )}
          </div>

          {/* Active Preset Subfolder Strip */}
          {activePreset && (
            <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-rail)] text-[11px]">
              <div className="flex flex-wrap items-center gap-2 min-w-0 flex-1">
                <FolderOpen className="w-3.5 h-3.5 text-[var(--ui-text-muted)] shrink-0" />
                {renamingPreset ? (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <input
                      id="input-rename-ai-preset"
                      type="text"
                      value={renameDraft}
                      maxLength={40}
                      onChange={(e) => setRenameDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') handleConfirmRename();
                        if (e.key === 'Escape') setRenamingPreset(false);
                      }}
                      placeholder="输入新预设名称"
                      className="ui-input-base h-7 px-2 rounded text-xs"
                    />
                    <button
                      id="btn-confirm-rename-preset"
                      type="button"
                      onClick={handleConfirmRename}
                      className="ui-btn-tactile ui-btn-primary h-7 px-2.5 rounded font-medium cursor-pointer whitespace-nowrap shrink-0"
                    >
                      保存名称
                    </button>
                    <button
                      type="button"
                      onClick={() => setRenamingPreset(false)}
                      className="ui-btn-tactile ui-btn-secondary h-7 px-2 rounded text-[var(--ui-text-secondary)] cursor-pointer whitespace-nowrap shrink-0"
                    >
                      取消
                    </button>
                  </div>
                ) : (
                  <>
                    <span className="text-[var(--ui-text-muted)] whitespace-nowrap">
                      保存路径
                    </span>
                    <span
                      id="ai-preset-folder-preview"
                      className="font-mono text-[var(--ui-text)] truncate max-w-md"
                      title={activeSubdirPreview}
                    >
                      {activeSubdirPreview}
                    </span>
                    <button
                      id="btn-rename-ai-preset"
                      type="button"
                      onClick={() => {
                        setRenameDraft(activePreset.name);
                        setRenamingPreset(true);
                      }}
                      className="inline-flex items-center gap-1 text-[var(--ui-text-muted)] hover:text-[var(--ui-text)] cursor-pointer whitespace-nowrap shrink-0 transition-colors"
                    >
                      <Pencil className="w-3 h-3" />
                      <span>重命名</span>
                    </button>
                  </>
                )}
              </div>

              <div className="flex items-center gap-2.5 text-[var(--ui-text-muted)] shrink-0 tabular-nums">
                <button
                  type="button"
                  onClick={() => onOpenAiFilterHistory?.('passed', activePreset.id)}
                  className="hover:text-[var(--ui-text)] cursor-pointer whitespace-nowrap shrink-0 transition-colors"
                >
                  通过 {activePassedCount}
                </button>
                <span className="text-[var(--ui-border-strong)]" aria-hidden="true">·</span>
                <button
                  type="button"
                  onClick={() => onOpenAiFilterHistory?.('rejected', activePreset.id)}
                  className="hover:text-[var(--ui-text)] cursor-pointer whitespace-nowrap shrink-0 transition-colors"
                >
                  淘汰 {activeRejectedCount}
                </button>
              </div>
            </div>
          )}

          {/* Inline Add Preset Form */}
          <CollapsibleBody open={addingPreset}>
            <div className="p-3 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-rail)] space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <input
                  id="input-ai-preset-name"
                  type="text"
                  value={presetNameDraft}
                  maxLength={40}
                  onChange={(e) => {
                    setPresetNameDraft(e.target.value);
                    if (presetError) setPresetError('');
                  }}
                  placeholder="预设名称"
                  className="ui-input-base flex-1 min-w-[200px] h-8 px-2.5 rounded-md text-xs placeholder:text-[var(--ui-text-muted)]"
                />
                <div className="flex items-center gap-1.5">
                  <button
                    id="btn-save-ai-preset"
                    type="button"
                    onClick={handleSaveNewPreset}
                    className="ui-btn-tactile ui-btn-primary h-8 px-3 rounded-md text-xs font-medium cursor-pointer whitespace-nowrap shrink-0"
                  >
                    创建预设
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAddingPreset(false);
                      setPresetError('');
                    }}
                    className="ui-btn-tactile ui-btn-secondary h-8 px-2.5 rounded-md text-xs text-[var(--ui-text-secondary)] cursor-pointer whitespace-nowrap shrink-0"
                  >
                    取消
                  </button>
                </div>
              </div>
              <textarea
                ref={presetPromptRef}
                id="input-ai-preset-prompt"
                value={presetPromptDraft}
                onChange={(e) => {
                  setPresetPromptDraft(e.target.value);
                  if (presetError) setPresetError('');
                }}
                placeholder="输入要保存为新预设的筛选提示词..."
                className="ui-scroll ui-input-base w-full min-h-[64px] max-h-[200px] resize-none px-2.5 py-2 rounded-md text-xs leading-relaxed placeholder:text-[var(--ui-text-muted)]"
              />
              {presetError && (
                <p className="text-[11px] text-[var(--ui-danger)]">{presetError}</p>
              )}
            </div>
          </CollapsibleBody>

          <textarea
            ref={promptTextareaRef}
            id="opt-ai-filter-prompt"
            value={saveOpts.aiFilterPrompt}
            onChange={(e) => {
              setPresetStatusHint('');
              onUpdateSaveOpts({ aiFilterPrompt: e.target.value });
            }}
            placeholder={DEFAULT_AI_FILTER_PROMPT || '输入筛选条件，例如：画面主体、风格、构图要求与需排除的内容...'}
            className="ui-scroll ui-input-base w-full min-h-[88px] max-h-[260px] resize-none px-3.5 py-2.5 rounded-lg text-xs leading-relaxed placeholder:text-[var(--ui-text-muted)]"
          />

          {/* Prompt Edit 45% Diff Assessment + Manual Override */}
          {hasUnsavedPromptDiff && promptDiff && activePreset && (
            <div
              id="ai-prompt-diff-bar"
              className="ui-enter p-3.5 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-rail)] space-y-2.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <div className="text-[var(--ui-text-secondary)]">
                  {activePresetIsBlank ? (
                    <span>
                      当前预设「{activePreset.name}」为空白，可直接写入或另存为新预设
                    </span>
                  ) : (
                    <>
                      <span>相对预设「{activePreset.name}」提示词差异约 </span>
                      <strong className="font-mono tabular-nums text-[var(--ui-text)]">
                        {promptDiff.diffPct}%
                      </strong>
                      <span className="text-[var(--ui-text-muted)]">
                        {promptDiff.isMajorChange
                          ? ' · 改动超过 45%，建议新建预设'
                          : ' · 改动低于 45%，建议更新当前预设'}
                      </span>
                    </>
                  )}
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    id="btn-mode-update-preset"
                    type="button"
                    onClick={() => onChangePromptCommitMode?.('update')}
                    className={`ui-btn-tactile px-2.5 py-1 rounded-md border text-[11px] font-medium cursor-pointer whitespace-nowrap shrink-0 ${
                      effectiveEditAction === 'update'
                        ? 'border-[var(--ui-accent-border)] bg-[var(--ui-accent-soft)] text-[var(--ui-accent-text)]'
                        : 'ui-btn-secondary text-[var(--ui-text-secondary)]'
                    }`}
                  >
                    更新当前预设
                  </button>
                  <button
                    id="btn-mode-create-preset"
                    type="button"
                    onClick={() => onChangePromptCommitMode?.('create')}
                    className={`ui-btn-tactile px-2.5 py-1 rounded-md border text-[11px] font-medium cursor-pointer whitespace-nowrap shrink-0 ${
                      effectiveEditAction === 'create'
                        ? 'border-[var(--ui-accent-border)] bg-[var(--ui-accent-soft)] text-[var(--ui-accent-text)]'
                        : 'ui-btn-secondary text-[var(--ui-text-secondary)]'
                    }`}
                  >
                    新建预设与文件夹
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                {effectiveEditAction === 'create' && (
                  <input
                    id="input-variant-preset-name"
                    type="text"
                    value={newVariantNameDraft}
                    maxLength={40}
                    onChange={(e) => setNewVariantNameDraft(e.target.value)}
                    placeholder="新预设名称（留空自动命名）"
                    className="ui-input-base flex-1 min-w-[210px] h-8 px-2.5 rounded-md text-xs placeholder:text-[var(--ui-text-muted)]"
                  />
                )}

                <div className="flex items-center gap-2 ml-auto">
                  <button
                    type="button"
                    onClick={() => {
                      onChangePromptCommitMode?.('auto');
                      onUpdateSaveOpts({ aiFilterPrompt: activePreset.prompt });
                    }}
                    className="ui-btn-tactile ui-btn-secondary h-8 px-2.5 rounded-md text-xs text-[var(--ui-text-secondary)] cursor-pointer whitespace-nowrap shrink-0"
                  >
                    还原预设词
                  </button>
                  <button
                    id="btn-commit-prompt-diff"
                    type="button"
                    onClick={handleCommitPromptEdit}
                    className="ui-btn-tactile ui-btn-primary inline-flex items-center gap-1.5 h-8 px-3 rounded-md text-xs font-medium cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>
                      {effectiveEditAction === 'create'
                        ? '确认新建预设并建文件夹'
                        : '确认更新当前预设'}
                    </span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {presetStatusHint && (
            <p className="text-[11px] text-[var(--ui-success)]">
              {presetStatusHint}
            </p>
          )}
        </div>

        {/* Per-preset AI Dedup Ledgers + Cross-preset Checkboxes */}
        <div className="pt-4 border-t border-[var(--ui-border)] space-y-2.5 text-[var(--ui-text-secondary)]">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-5">
              <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                <input
                  id="opt-ai-skip-rejected"
                  type="checkbox"
                  checked={isActiveRejectedChecked}
                  onChange={(e) => {
                    if (activePresetId) {
                      togglePresetRejectedId(activePresetId, e.target.checked);
                    } else {
                      onUpdateSaveOpts({ aiFilterSkipRejected: e.target.checked });
                    }
                  }}
                  className="rounded border-[var(--ui-border-strong)] ui-accent-checkbox"
                />
                <span className="tabular-nums">
                  跳过已淘汰（{activeRejectedCount}）
                </span>
              </label>

              <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                <input
                  id="opt-ai-skip-passed"
                  type="checkbox"
                  checked={isActivePassedChecked}
                  onChange={(e) => {
                    if (activePresetId) {
                      togglePresetPassedId(activePresetId, e.target.checked);
                    } else {
                      onUpdateSaveOpts({ aiFilterSkipPassed: e.target.checked });
                    }
                  }}
                  className="rounded border-[var(--ui-border-strong)] ui-accent-checkbox"
                />
                <span className="tabular-nums">
                  跳过已通过（{activePassedCount}）
                </span>
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              {otherPresetEntries.length > 0 && (
                <button
                  id="btn-toggle-cross-preset-dedup"
                  type="button"
                  onClick={() => setCrossPresetOpen((v) => !v)}
                  className={`ui-btn-tactile inline-flex items-center gap-1 px-2.5 py-1 rounded-md border cursor-pointer whitespace-nowrap shrink-0 ${
                    extraSelectedCount > 0 || crossPresetOpen
                      ? 'border-[var(--ui-accent-border)] bg-[var(--ui-accent-soft)] text-[var(--ui-accent-text)]'
                      : 'ui-btn-secondary text-[var(--ui-text-secondary)]'
                  }`}
                >
                  <span className="tabular-nums">
                    {extraSelectedCount > 0
                      ? `跨预设跳过 ${extraSelectedCount} 个`
                      : `跨预设去重 (${otherPresetEntries.length})`}
                  </span>
                  <ChevronDown
                    className={`w-3.5 h-3.5 transition-transform duration-150 ${
                      crossPresetOpen ? 'rotate-180' : ''
                    }`}
                  />
                </button>
              )}

              {activePresetId && (
                <button
                  id="btn-ai-dedup-only-current"
                  type="button"
                  onClick={() => applyDedupIdsUpdate([activePresetId], [activePresetId])}
                  className="ui-btn-tactile ui-btn-secondary px-2 py-1 rounded text-[var(--ui-text-secondary)] cursor-pointer whitespace-nowrap shrink-0"
                >
                  仅当前预设
                </button>
              )}

              <button
                id="btn-ai-dedup-select-all"
                type="button"
                onClick={() => {
                  const allIds = [
                    ...(activePresetId ? [activePresetId] : []),
                    ...otherPresetEntries.map((r) => r.id),
                  ];
                  applyDedupIdsUpdate(allIds, allIds);
                }}
                className="ui-btn-tactile ui-btn-secondary px-2 py-1 rounded text-[var(--ui-text-secondary)] cursor-pointer whitespace-nowrap shrink-0"
              >
                全选
              </button>

              <button
                id="btn-ai-dedup-select-none"
                type="button"
                onClick={() => applyDedupIdsUpdate([], [])}
                className="ui-btn-tactile ui-btn-secondary px-2 py-1 rounded text-[var(--ui-text-secondary)] cursor-pointer whitespace-nowrap shrink-0"
              >
                全不选
              </button>
            </div>
          </div>

          {/* Collapsible Cross-Preset Selection Table */}
          {otherPresetEntries.length > 0 && (
            <CollapsibleBody open={crossPresetOpen}>
              <div
                id="cross-preset-dedup-panel"
                className="rounded-lg border border-[var(--ui-border)] bg-[var(--ui-rail)] divide-y divide-[var(--ui-border)]"
              >
                {otherPresetEntries.map((row) => (
                  <div
                    key={row.id}
                    className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="font-medium text-[var(--ui-text)] truncate">
                        {row.name}
                      </span>
                      {row.isLegacy && (
                        <span className="text-[11px] text-[var(--ui-text-muted)]">
                          · 历史迁移库
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-4 shrink-0 tabular-nums">
                      <label className="inline-flex items-center gap-1.5 cursor-pointer select-none text-[var(--ui-text-secondary)]">
                        <input
                          type="checkbox"
                          checked={passedSet.has(row.id)}
                          onChange={(e) => togglePresetPassedId(row.id, e.target.checked)}
                          className="rounded border-[var(--ui-border-strong)] ui-accent-checkbox"
                        />
                        <span>跳过已通过 ({row.passed})</span>
                      </label>
                      <label className="inline-flex items-center gap-1.5 cursor-pointer select-none text-[var(--ui-text-secondary)]">
                        <input
                          type="checkbox"
                          checked={rejectedSet.has(row.id)}
                          onChange={(e) => togglePresetRejectedId(row.id, e.target.checked)}
                          className="rounded border-[var(--ui-border-strong)] ui-accent-checkbox"
                        />
                        <span>跳过已淘汰 ({row.rejected})</span>
                      </label>
                    </div>
                  </div>
                ))}
              </div>
            </CollapsibleBody>
          )}
        </div>

        {/* Post-AI-Pass Sync to Telegram */}
        <div className="pt-4 border-t border-[var(--ui-border)] space-y-2.5 text-[var(--ui-text-secondary)]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-3 min-w-0">
              <label className="inline-flex items-center gap-2 cursor-pointer select-none text-[var(--ui-text)] font-medium">
                <input
                  id="opt-ai-tg-push-enabled"
                  type="checkbox"
                  checked={saveOpts.aiFilterTgPushEnabled}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    onUpdateSaveOpts({ aiFilterTgPushEnabled: checked });
                    if (checked) setTgSyncOpen(true);
                  }}
                  className="rounded border-[var(--ui-border-strong)] ui-accent-checkbox"
                />
                <Send className="w-3.5 h-3.5 text-[var(--ui-text-muted)]" />
                <span>通过后同步发送到 TG</span>
              </label>
              <span className="text-xs text-[var(--ui-text-muted)] truncate">
                {saveOpts.aiFilterTgTargetMode === 'existing'
                  ? `目标：${saveOpts.aiFilterTgTargetTitle || (saveOpts.aiFilterTgTargetChatId === 'me' ? 'Saved Messages' : saveOpts.aiFilterTgTargetChatId || 'Saved Messages')}`
                  : `私人群：${renderAiTgGroupTitle(saveOpts.aiFilterTgGroupTemplate || DEFAULT_AI_FILTER_TG_GROUP_TEMPLATE, activePreset?.name || '默认预设')}`}
              </span>
            </div>

            <button
              id="btn-toggle-ai-tg-sync"
              type="button"
              onClick={() => setTgSyncOpen((v) => !v)}
              className={`ui-btn-tactile inline-flex items-center gap-1 px-2.5 py-1 rounded-md border text-xs cursor-pointer whitespace-nowrap shrink-0 ${
                saveOpts.aiFilterTgPushEnabled || tgSyncOpen
                  ? 'border-[var(--ui-accent-border)] bg-[var(--ui-accent-soft)] text-[var(--ui-accent-text)]'
                  : 'ui-btn-secondary text-[var(--ui-text-secondary)]'
              }`}
            >
              <span>{tgSyncOpen ? '收起设置' : '同步设置'}</span>
              <ChevronDown
                className={`w-3.5 h-3.5 transition-transform duration-150 ${tgSyncOpen ? 'rotate-180' : ''}`}
              />
            </button>
          </div>

          <CollapsibleBody open={tgSyncOpen}>
            <div
              id="ai-tg-sync-panel"
              className="rounded-lg border border-[var(--ui-border)] bg-[var(--ui-rail)] p-3.5 space-y-3 text-xs"
            >
              {!tgStatus?.isAuthorized && (
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-[var(--ui-border)] text-amber-700 dark:text-amber-300">
                  <span className="inline-flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    <span>当前未登录 Telegram 账号；可先预配规则，执行自动同步前需先登录。</span>
                  </span>
                  {onOpenTgLogin && (
                    <button
                      type="button"
                      onClick={onOpenTgLogin}
                      className="ui-btn-tactile ui-btn-secondary h-7 px-2.5 rounded-md text-xs cursor-pointer whitespace-nowrap shrink-0"
                    >
                      打开 TG 登录
                    </button>
                  )}
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[var(--ui-text-muted)] shrink-0">发送目标：</span>
                <div className="inline-flex items-center rounded-lg border border-[var(--ui-border)] bg-[var(--ui-surface)] p-0.5">
                  <button
                    id="btn-ai-tg-mode-auto"
                    type="button"
                    onClick={() => onUpdateSaveOpts({ aiFilterTgTargetMode: 'auto_preset' })}
                    className={`h-7 px-2.5 rounded-md text-xs cursor-pointer whitespace-nowrap transition-colors ${
                      saveOpts.aiFilterTgTargetMode === 'auto_preset'
                        ? 'bg-[var(--ui-accent-soft)] text-[var(--ui-accent-text)] font-medium'
                        : 'text-[var(--ui-text-secondary)] hover:text-[var(--ui-text)]'
                    }`}
                  >
                    按预设建/复用私人群组
                  </button>
                  <button
                    id="btn-ai-tg-mode-existing"
                    type="button"
                    onClick={() =>
                      onUpdateSaveOpts({
                        aiFilterTgTargetMode: 'existing',
                        ...(saveOpts.aiFilterTgTargetChatId
                          ? {}
                          : { aiFilterTgTargetChatId: 'me', aiFilterTgTargetTitle: 'Saved Messages' }),
                      })
                    }
                    className={`h-7 px-2.5 rounded-md text-xs cursor-pointer whitespace-nowrap transition-colors ${
                      saveOpts.aiFilterTgTargetMode === 'existing'
                        ? 'bg-[var(--ui-accent-soft)] text-[var(--ui-accent-text)] font-medium'
                        : 'text-[var(--ui-text-secondary)] hover:text-[var(--ui-text)]'
                    }`}
                  >
                    指定已有群组 / 收藏夹
                  </button>
                </div>
              </div>

              {saveOpts.aiFilterTgTargetMode === 'auto_preset' ? (
                <div className="flex flex-wrap items-center gap-2">
                  <label htmlFor="input-ai-tg-template" className="text-[var(--ui-text-muted)] shrink-0">
                    群名模板：
                  </label>
                  <input
                    id="input-ai-tg-template"
                    type="text"
                    maxLength={80}
                    value={saveOpts.aiFilterTgGroupTemplate}
                    onChange={(e) => onUpdateSaveOpts({ aiFilterTgGroupTemplate: e.target.value })}
                    placeholder={DEFAULT_AI_FILTER_TG_GROUP_TEMPLATE}
                    className="ui-input-base h-8 px-2.5 rounded-md text-xs w-48 sm:w-56 placeholder:text-[var(--ui-text-muted)]"
                  />
                  <span className="text-[var(--ui-text-muted)]">
                    支持 <code className="font-mono text-[var(--ui-text-secondary)]">{'{preset}'}</code>
                    {' / '}
                    <code className="font-mono text-[var(--ui-text-secondary)]">{'{tag}'}</code>
                    ，当前预览：
                    <span className="font-medium text-[var(--ui-text)]">
                      「{renderAiTgGroupTitle(saveOpts.aiFilterTgGroupTemplate || DEFAULT_AI_FILTER_TG_GROUP_TEMPLATE, activePreset?.name || '默认预设')}」
                    </span>
                  </span>
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[var(--ui-text-muted)] shrink-0">目标对话：</span>
                  <div className="min-w-[240px] max-w-sm flex-1">
                    <SelectField
                      id="select-ai-tg-existing-target"
                      ariaLabel="选择已有 Telegram 群组或收藏夹"
                      value={saveOpts.aiFilterTgTargetChatId || 'me'}
                      options={[
                        { value: 'me', label: '我的收藏 (Saved Messages)' },
                        ...tgDialogs.map((d) => ({
                          value: d.id,
                          label: d.title,
                        })),
                        ...(saveOpts.aiFilterTgTargetChatId &&
                        saveOpts.aiFilterTgTargetChatId !== 'me' &&
                        !tgDialogs.some((d) => d.id === saveOpts.aiFilterTgTargetChatId)
                          ? [
                              {
                                value: saveOpts.aiFilterTgTargetChatId,
                                label: saveOpts.aiFilterTgTargetTitle || `对话 ${saveOpts.aiFilterTgTargetChatId}`,
                              },
                            ]
                          : []),
                      ]}
                      onChange={(val) => {
                        if (val === 'me') {
                          onUpdateSaveOpts({
                            aiFilterTgTargetChatId: 'me',
                            aiFilterTgTargetTitle: 'Saved Messages',
                          });
                        } else {
                          const matched = tgDialogs.find((d) => d.id === val);
                          onUpdateSaveOpts({
                            aiFilterTgTargetChatId: val,
                            aiFilterTgTargetTitle: matched?.title || val,
                          });
                        }
                      }}
                      fullWidth
                      size="sm"
                      tone="card"
                    />
                  </div>
                  {onRefreshTgDialogs && (
                    <button
                      type="button"
                      disabled={tgDialogsLoading}
                      onClick={onRefreshTgDialogs}
                      title="刷新 Telegram 对话列表"
                      className="ui-btn-tactile ui-btn-secondary inline-flex items-center gap-1 h-7 px-2.5 rounded-md text-xs cursor-pointer whitespace-nowrap shrink-0"
                    >
                      <RefreshCw className={`w-3 h-3 ${tgDialogsLoading ? 'animate-spin' : ''}`} />
                      <span>刷新列表</span>
                    </button>
                  )}
                </div>
              )}

              <div className="flex flex-wrap items-center gap-x-5 gap-y-2 pt-0.5">
                <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                  <input
                    id="opt-ai-tg-album-batch"
                    type="checkbox"
                    checked={saveOpts.aiFilterTgAlbumBatch}
                    onChange={(e) => onUpdateSaveOpts({ aiFilterTgAlbumBatch: e.target.checked })}
                    className="rounded border-[var(--ui-border-strong)] ui-accent-checkbox"
                  />
                  <span>10 张合并相册</span>
                </label>

                <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                  <input
                    id="opt-ai-tg-include-source"
                    type="checkbox"
                    checked={saveOpts.aiFilterTgIncludeSource}
                    onChange={(e) => onUpdateSaveOpts({ aiFilterTgIncludeSource: e.target.checked })}
                    className="rounded border-[var(--ui-border-strong)] ui-accent-checkbox"
                  />
                  <span>上传附带来源链接</span>
                </label>

                <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                  <input
                    id="opt-ai-tg-delete-local"
                    type="checkbox"
                    checked={saveOpts.aiFilterTgDeleteLocal}
                    onChange={(e) => onUpdateSaveOpts({ aiFilterTgDeleteLocal: e.target.checked })}
                    className="rounded border-[var(--ui-border-strong)] ui-accent-checkbox"
                  />
                  <span>发送成功后删本地原图</span>
                </label>

                {saveOpts.aiFilterTgDeleteLocal && (
                  <span className="text-[11px] text-amber-600 dark:text-amber-400">
                    仅在确认转发/上传成功后删除对应本地文件
                  </span>
                )}
              </div>
            </div>
          </CollapsibleBody>
        </div>
      </div>
    </section>
  );
};

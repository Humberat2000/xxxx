import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, ArrowLeft, ChevronDown, FlaskConical, FolderOpen, KeyRound, Pencil, Play, Plus, RotateCcw, Save, X } from 'lucide-react';
import {
  calculatePromptDiffRatio,
  DEFAULT_AI_FILTER_PROMPT,
  DEFAULT_AI_FILTER_PROMPT_PRESETS,
  DEFAULT_AI_MODEL_PARAMS,
  LEGACY_ARCHIVE_PRESET_ID,
  LEGACY_ARCHIVE_PRESET_NAME,
  normalizeAiFilterBatchSize,
  normalizeAiFilterMaxImages,
  sanitizePresetFolderName,
  type AiModelParams,
  type AiReasoningEffort,
} from '../../ai_model_params';
import type {
  AiFilterCounts,
  AiFilterErrorPolicy,
  AiFilterPromptPreset,
  AiVisionModelCatalogItem,
  SaveOptionsState,
} from '../types/console';
import { CollapsibleBody } from './CollapsibleBody';
import { ModelParamsPopoverButton } from './ModelParamsControl';
import { SelectField } from './SelectField';
import { VisionModelCascadingPicker } from './VisionModelCascadingPicker';

export type PromptEditCommitMode = 'auto' | 'update' | 'create';

interface AiVisionFilterPanelProps {
  saveOpts: SaveOptionsState;
  onUpdateSaveOpts: (patch: Partial<SaveOptionsState>) => void;
  activeModel?: string;
  aiVisionModel?: string;
  aiVisionReasoningEffort?: AiReasoningEffort;
  aiVisionModelParams?: AiModelParams;
  visionModelCatalog?: AiVisionModelCatalogItem[];
  visionModelSaving?: boolean;
  onChangeVisionConfig?: (nextModel: string, nextEffort: AiReasoningEffort) => Promise<void> | void;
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
  targetSummaryText?: string;
  isTaskRunning?: boolean;
  onBackToTarget?: () => void;
  onRunSimulate?: () => void;
  onStartDownload?: () => void;
}

function joinPreviewSubdir(baseDir: string, folderName: string): string {
  const cleanBase = String(baseDir || './downloads').trim().replace(/[\\/]+$/, '');
  const sep = cleanBase.includes('\\') && !cleanBase.includes('/') ? '\\' : '/';
  return `${cleanBase}${sep}${folderName}`;
}

export const AiVisionFilterPanel: React.FC<AiVisionFilterPanelProps> = ({
  saveOpts,
  onUpdateSaveOpts,
  activeModel = '',
  aiVisionModel = '',
  aiVisionReasoningEffort = 'auto',
  aiVisionModelParams,
  visionModelCatalog = [],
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
  targetSummaryText = '',
  isTaskRunning = false,
  onBackToTarget,
  onRunSimulate,
  onStartDownload,
}) => {
  const [batchSizeDraft, setBatchSizeDraft] = useState(() => String(saveOpts.aiFilterBatchSize));
  const [maxImagesDraft, setMaxImagesDraft] = useState(() => String(saveOpts.aiFilterMaxImages));
  const [editingBatchSize, setEditingBatchSize] = useState(false);
  const [editingMaxImages, setEditingMaxImages] = useState(false);
  const [addingPreset, setAddingPreset] = useState(false);
  const [presetNameDraft, setPresetNameDraft] = useState('');
  const [presetPromptDraft, setPresetPromptDraft] = useState('');
  const [presetError, setPresetError] = useState('');
  const [renamingPreset, setRenamingPreset] = useState(false);
  const [renameDraft, setRenameDraft] = useState('');
  const [newVariantNameDraft, setNewVariantNameDraft] = useState('');
  const [crossPresetOpen, setCrossPresetOpen] = useState(false);
  const [presetStatusHint, setPresetStatusHint] = useState('');
  const promptTextareaRef = useRef<HTMLTextAreaElement>(null);

  useLayoutEffect(() => {
    const el = promptTextareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    const nextH = Math.min(260, Math.max(88, el.scrollHeight));
    el.style.height = `${nextH}px`;
  }, [saveOpts.aiFilterPrompt, saveOpts.aiFilterEnabled]);

  useEffect(() => {
    if (!editingBatchSize) {
      setBatchSizeDraft(String(saveOpts.aiFilterBatchSize));
    }
  }, [saveOpts.aiFilterBatchSize, editingBatchSize]);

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
      className="p-5 sm:p-6 space-y-5"
    >
      {/* Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-zinc-100 dark:border-zinc-800/80">
        <div className="min-w-0 flex flex-wrap items-center gap-2.5">
          <h2 className="text-base font-semibold tracking-tight text-zinc-950 dark:text-zinc-50 shrink-0">
            AI 识图
          </h2>
          <VisionModelCascadingPicker
            activeModel={activeModel}
            aiVisionModel={aiVisionModel}
            aiVisionReasoningEffort={aiVisionReasoningEffort}
            catalog={visionModelCatalog}
            saving={visionModelSaving}
            onChangeVisionModel={(nextModel, nextEffort) =>
              onChangeVisionConfig?.(nextModel, nextEffort)
            }
            onOpenModelSettings={() => onOpenModelSettings?.()}
          />
          {onChangeVisionModelParams && onCommitVisionModelParams && onResetVisionModelParams && (
            <ModelParamsPopoverButton
              idPrefix="vision"
              scopeLabel="识图模型"
              model={(aiVisionModel || activeModel || '').trim()}
              value={aiVisionModelParams || DEFAULT_AI_MODEL_PARAMS}
              onChange={onChangeVisionModelParams}
              onCommit={onCommitVisionModelParams}
              onReset={onResetVisionModelParams}
            />
          )}
        </div>

        {/* Always-accessible Right Controls */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            id="btn-open-ai-rejected"
            type="button"
            onClick={() => onOpenAiFilterHistory?.('rejected', 'all')}
            className="ui-btn-tactile inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-xs text-zinc-600 dark:text-zinc-300 hover:text-zinc-950 dark:hover:text-zinc-100 hover:bg-zinc-50 dark:hover:bg-zinc-800 cursor-pointer whitespace-nowrap shrink-0"
          >
            <span>淘汰库</span>
            <span className="font-mono tabular-nums text-zinc-950 dark:text-zinc-50 font-medium">
              {aiRejectedCount}
            </span>
          </button>

          <button
            id="btn-open-ai-passed"
            type="button"
            onClick={() => onOpenAiFilterHistory?.('passed', 'all')}
            className="ui-btn-tactile inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-xs text-zinc-600 dark:text-zinc-300 hover:text-zinc-950 dark:hover:text-zinc-100 hover:bg-zinc-50 dark:hover:bg-zinc-800 cursor-pointer whitespace-nowrap shrink-0"
          >
            <span>通过库</span>
            <span className="font-mono tabular-nums text-zinc-950 dark:text-zinc-50 font-medium">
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
                ? 'border-emerald-600/40 dark:border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                : 'border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#09090B] text-zinc-600 dark:text-zinc-300 hover:border-zinc-300 dark:hover:border-zinc-700'
            }`}
          >
            <span
              className={`relative inline-flex w-7 h-4 rounded-full transition-colors duration-200 ${
                saveOpts.aiFilterEnabled
                  ? 'bg-emerald-600 dark:bg-emerald-500'
                  : 'bg-zinc-300 dark:bg-zinc-700'
              }`}
              aria-hidden="true"
            >
              <span
                className={`absolute top-0.5 left-0.5 w-3 h-3 rounded-full bg-white shadow-xs transition-transform duration-200 ease-[cubic-bezier(0.34,1.56,0.64,1)] ${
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
          <div className="rounded-lg border border-amber-200/90 dark:border-amber-800/70 bg-amber-50/80 dark:bg-amber-950/25 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5 text-amber-900 dark:text-amber-200">
            <div className="flex items-center gap-2 min-w-0">
              <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
              <span>尚未检测到已绑定 API Key 的可用识图模型，开启筛选前需先完成模型绑定。</span>
            </div>
            {onOpenModelSettings && (
              <button
                type="button"
                onClick={onOpenModelSettings}
                className="ui-btn-tactile inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md bg-amber-600 hover:bg-amber-700 text-white font-medium cursor-pointer shrink-0 shadow-xs transition-colors"
              >
                <KeyRound className="w-3.5 h-3.5" />
                <span>去配置 API 与模型</span>
              </button>
            )}
          </div>
        )}

        {saveOpts.aiFilterEnabled && !currentPromptTrimmed && (
          <div className="rounded-lg border border-amber-200/90 dark:border-amber-800/70 bg-amber-50/80 dark:bg-amber-950/25 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5 text-amber-900 dark:text-amber-200">
            <div className="flex items-center gap-2 min-w-0">
              <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
              <span>AI 识图已开启，但筛选提示词为空，任务启动前需先填写保留条件。</span>
            </div>
            <button
              type="button"
              onClick={() => promptTextareaRef.current?.focus()}
              className="ui-btn-tactile h-7 px-2.5 rounded-md border border-amber-300 dark:border-amber-700 bg-white dark:bg-zinc-900 text-amber-900 dark:text-amber-200 hover:bg-amber-100/70 font-medium cursor-pointer shrink-0 transition-colors"
            >
              立即填写提示词
            </button>
          </div>
        )}

        {/* Numeric + Policy Controls Strip */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
          <div>
            <label
              htmlFor="opt-ai-filter-batch-size"
              className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1"
            >
              单批并发
            </label>
            <input
              id="opt-ai-filter-batch-size"
              type="number"
              min={1}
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
              className="w-full h-9 px-2.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#09090B] text-xs font-mono tabular-nums text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-zinc-900 dark:focus:border-zinc-400 transition-colors"
            />
          </div>

          <div>
            <label
              htmlFor="opt-ai-filter-max-images"
              className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1"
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
              className="w-full h-9 px-2.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#09090B] text-xs font-mono tabular-nums text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-zinc-900 dark:focus:border-zinc-400 transition-colors"
            />
          </div>

          <div>
            <label
              htmlFor="opt-ai-filter-error-policy"
              className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1"
            >
              异常策略
            </label>
            <SelectField
              id="opt-ai-filter-error-policy"
              value={saveOpts.aiFilterErrorPolicy}
              fullWidth
              tone="soft"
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
        <div className="space-y-3 pt-3 border-t border-zinc-100 dark:border-zinc-800/80">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label
              htmlFor="opt-ai-filter-prompt"
              className="text-xs font-medium text-zinc-700 dark:text-zinc-300"
            >
              筛选预设
            </label>
            <div className="flex items-center gap-3">
              <button
                id="btn-add-ai-filter-preset"
                type="button"
                onClick={() => (addingPreset ? setAddingPreset(false) : openAddPreset())}
                className="ui-btn-tactile inline-flex items-center gap-1 text-xs font-medium text-zinc-800 dark:text-zinc-200 hover:text-zinc-950 dark:hover:text-white cursor-pointer whitespace-nowrap shrink-0"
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
                className="ui-btn-tactile inline-flex items-center gap-1 text-xs text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-200 cursor-pointer whitespace-nowrap shrink-0"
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
                  className={`ui-btn-tactile inline-flex items-center rounded-md border text-[11px] ${
                    isActive
                      ? 'border-zinc-900 bg-zinc-900 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-950 shadow-xs'
                      : 'border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#09090B] text-zinc-700 dark:text-zinc-300 hover:border-zinc-300 dark:hover:border-zinc-700'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => handleSelectPreset(preset)}
                    title={`${preset.name}\n子目录: ${preset.folderName || preset.name}\n${preset.prompt}`}
                    className="px-2.5 py-1 font-medium cursor-pointer truncate max-w-[200px] whitespace-nowrap"
                  >
                    {preset.name}
                    {totalRec > 0 && (
                      <span className="ml-1 font-mono tabular-nums opacity-75">
                        ({cnt.passed}/{cnt.rejected})
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeletePreset(preset.id)}
                    aria-label={`删除预设 ${preset.name}`}
                    title={`删除预设「${preset.name}」（仅移除入口，不删除已下载图片与文件夹）`}
                    className={`pr-1.5 pl-0.5 py-1 cursor-pointer transition-colors shrink-0 ${
                      isActive
                        ? 'text-white/60 hover:text-white dark:text-zinc-500 dark:hover:text-zinc-950'
                        : 'text-zinc-400 hover:text-rose-600 dark:hover:text-rose-400'
                    }`}
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              );
            })}
            {presets.length === 0 && (
              <div className="inline-flex flex-wrap items-center gap-2 text-[11px] text-zinc-500 dark:text-zinc-400">
                <span>暂无筛选预设</span>
                <button
                  type="button"
                  onClick={openAddPreset}
                  className="ui-btn-tactile inline-flex items-center gap-1 px-2 py-0.5 rounded border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-800 dark:text-zinc-200 hover:border-zinc-400 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Plus className="w-3 h-3" />
                  <span>新建预设</span>
                </button>
                <button
                  type="button"
                  onClick={handleRestoreDefaultPresets}
                  className="text-zinc-600 dark:text-zinc-300 hover:text-zinc-950 dark:hover:text-white underline underline-offset-2 cursor-pointer whitespace-nowrap shrink-0"
                >
                  恢复默认预设
                </button>
              </div>
            )}
          </div>

          {/* Active Preset Subfolder Strip */}
          {activePreset && (
            <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg border border-zinc-200/80 dark:border-zinc-800 bg-zinc-50 dark:bg-[#09090B] text-[11px]">
              <div className="flex flex-wrap items-center gap-2 min-w-0 flex-1">
                <FolderOpen className="w-3.5 h-3.5 text-zinc-500 dark:text-zinc-400 shrink-0" />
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
                      className="h-7 px-2 rounded border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-zinc-900 dark:focus:border-zinc-400"
                    />
                    <button
                      id="btn-confirm-rename-preset"
                      type="button"
                      onClick={handleConfirmRename}
                      className="ui-btn-tactile h-7 px-2.5 rounded bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-950 font-medium cursor-pointer whitespace-nowrap shrink-0"
                    >
                      保存名称
                    </button>
                    <button
                      type="button"
                      onClick={() => setRenamingPreset(false)}
                      className="ui-btn-tactile h-7 px-2 rounded border border-zinc-200 dark:border-zinc-800 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer whitespace-nowrap shrink-0"
                    >
                      取消
                    </button>
                  </div>
                ) : (
                  <>
                    <span className="text-zinc-500 dark:text-zinc-400 whitespace-nowrap">
                      保存路径
                    </span>
                    <span
                      id="ai-preset-folder-preview"
                      className="font-mono text-zinc-800 dark:text-zinc-200 truncate max-w-md"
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
                      className="inline-flex items-center gap-1 text-zinc-500 hover:text-zinc-950 dark:hover:text-zinc-100 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
                    >
                      <Pencil className="w-3 h-3" />
                      <span>重命名</span>
                    </button>
                  </>
                )}
              </div>

              <div className="flex items-center gap-2.5 text-zinc-500 dark:text-zinc-400 shrink-0 tabular-nums">
                <button
                  type="button"
                  onClick={() => onOpenAiFilterHistory?.('passed', activePreset.id)}
                  className="hover:text-zinc-950 dark:hover:text-zinc-100 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
                >
                  通过 {activePassedCount}
                </button>
                <span className="text-zinc-300 dark:text-zinc-700" aria-hidden="true">·</span>
                <button
                  type="button"
                  onClick={() => onOpenAiFilterHistory?.('rejected', activePreset.id)}
                  className="hover:text-zinc-950 dark:hover:text-zinc-100 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
                >
                  淘汰 {activeRejectedCount}
                </button>
              </div>
            </div>
          )}

          {/* Inline Add Preset Form */}
          <CollapsibleBody open={addingPreset}>
            <div className="p-3 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#09090B] space-y-2">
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
                  className="flex-1 min-w-[200px] h-8 px-2.5 rounded-md border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111113] text-xs text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:outline-none focus:border-zinc-900 dark:focus:border-zinc-400"
                />
                <div className="flex items-center gap-1.5">
                  <button
                    id="btn-save-ai-preset"
                    type="button"
                    onClick={handleSaveNewPreset}
                    className="ui-btn-tactile h-8 px-3 rounded-md bg-zinc-900 hover:bg-zinc-800 dark:bg-zinc-100 dark:hover:bg-white text-white dark:text-zinc-950 text-xs font-medium cursor-pointer whitespace-nowrap shrink-0"
                  >
                    创建预设
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAddingPreset(false);
                      setPresetError('');
                    }}
                    className="ui-btn-tactile h-8 px-2.5 rounded-md border border-zinc-200 dark:border-zinc-800 text-xs text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    取消
                  </button>
                </div>
              </div>
              <textarea
                id="input-ai-preset-prompt"
                rows={2}
                value={presetPromptDraft}
                onChange={(e) => {
                  setPresetPromptDraft(e.target.value);
                  if (presetError) setPresetError('');
                }}
                placeholder="输入要保存为新预设的筛选提示词..."
                className="ui-scroll w-full px-2.5 py-2 rounded-md border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111113] text-xs text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 leading-relaxed focus:outline-none focus:border-zinc-900 dark:focus:border-zinc-400"
              />
              {presetError && (
                <p className="text-[11px] text-rose-600 dark:text-rose-400">{presetError}</p>
              )}
            </div>
          </CollapsibleBody>

          <textarea
            ref={promptTextareaRef}
            id="opt-ai-filter-prompt"
            rows={3}
            value={saveOpts.aiFilterPrompt}
            onChange={(e) => {
              setPresetStatusHint('');
              onUpdateSaveOpts({ aiFilterPrompt: e.target.value });
            }}
            placeholder={DEFAULT_AI_FILTER_PROMPT || '输入筛选条件，例如：画面主体、风格、构图要求与需排除的内容...'}
            className="ui-scroll w-full min-h-[88px] max-h-[260px] resize-none overflow-y-auto px-3.5 py-2.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#09090B] text-xs text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 leading-relaxed focus:outline-none focus:border-zinc-900 dark:focus:border-zinc-400 transition-colors"
          />

          {/* Prompt Edit 45% Diff Assessment + Manual Override */}
          {hasUnsavedPromptDiff && promptDiff && activePreset && (
            <div
              id="ai-prompt-diff-bar"
              className="ui-enter p-3 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#09090B] space-y-2.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <div className="text-zinc-700 dark:text-zinc-200">
                  {activePresetIsBlank ? (
                    <span>
                      当前预设「{activePreset.name}」为空白，可直接写入或另存为新预设
                    </span>
                  ) : (
                    <>
                      <span>相对预设「{activePreset.name}」提示词差异约 </span>
                      <strong className="font-mono tabular-nums text-zinc-950 dark:text-white">
                        {promptDiff.diffPct}%
                      </strong>
                      <span className="text-zinc-500 dark:text-zinc-400">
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
                    className={`ui-btn-tactile px-2 py-1 rounded border text-[11px] font-medium cursor-pointer whitespace-nowrap shrink-0 ${
                      effectiveEditAction === 'update'
                        ? 'border-zinc-900 bg-zinc-900 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-950'
                        : 'border-zinc-200 dark:border-zinc-800 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800'
                    }`}
                  >
                    更新当前预设
                  </button>
                  <button
                    id="btn-mode-create-preset"
                    type="button"
                    onClick={() => onChangePromptCommitMode?.('create')}
                    className={`ui-btn-tactile px-2 py-1 rounded border text-[11px] font-medium cursor-pointer whitespace-nowrap shrink-0 ${
                      effectiveEditAction === 'create'
                        ? 'border-zinc-900 bg-zinc-900 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-950'
                        : 'border-zinc-200 dark:border-zinc-800 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800'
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
                    className="flex-1 min-w-[210px] h-8 px-2.5 rounded-md border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111113] text-xs text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:outline-none focus:border-zinc-900 dark:focus:border-zinc-400"
                  />
                )}

                <div className="flex items-center gap-2 ml-auto">
                  <button
                    type="button"
                    onClick={() => {
                      onChangePromptCommitMode?.('auto');
                      onUpdateSaveOpts({ aiFilterPrompt: activePreset.prompt });
                    }}
                    className="ui-btn-tactile h-8 px-2.5 rounded-md border border-zinc-200 dark:border-zinc-800 text-xs text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    还原预设词
                  </button>
                  <button
                    id="btn-commit-prompt-diff"
                    type="button"
                    onClick={handleCommitPromptEdit}
                    className="ui-btn-tactile inline-flex items-center gap-1.5 h-8 px-3 rounded-md bg-zinc-900 hover:bg-zinc-800 dark:bg-zinc-100 dark:hover:bg-white text-white dark:text-zinc-950 text-xs font-medium cursor-pointer whitespace-nowrap shrink-0 shadow-xs"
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
            <p className="text-[11px] text-emerald-600 dark:text-emerald-400">
              {presetStatusHint}
            </p>
          )}
        </div>

        {/* Per-preset AI Dedup Ledgers + Cross-preset Checkboxes */}
        <div className="pt-3 border-t border-zinc-100 dark:border-zinc-800/80 space-y-2.5 text-zinc-700 dark:text-zinc-300">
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
                  className="rounded border-zinc-300 dark:border-zinc-600 accent-zinc-900 dark:accent-zinc-100"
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
                  className="rounded border-zinc-300 dark:border-zinc-600 accent-zinc-900 dark:accent-zinc-100"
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
                  className={`ui-btn-tactile inline-flex items-center gap-1 px-2.5 py-1 rounded border cursor-pointer whitespace-nowrap shrink-0 ${
                    extraSelectedCount > 0 || crossPresetOpen
                      ? 'border-zinc-900 dark:border-zinc-100 bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-950'
                      : 'border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-zinc-600 dark:text-zinc-300 hover:text-zinc-950 dark:hover:text-zinc-100'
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
                  className="ui-btn-tactile px-2 py-1 rounded border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-zinc-600 dark:text-zinc-300 hover:text-zinc-950 dark:hover:text-zinc-100 cursor-pointer whitespace-nowrap shrink-0"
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
                className="ui-btn-tactile px-2 py-1 rounded border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-zinc-600 dark:text-zinc-300 hover:text-zinc-950 dark:hover:text-zinc-100 cursor-pointer whitespace-nowrap shrink-0"
              >
                全选
              </button>

              <button
                id="btn-ai-dedup-select-none"
                type="button"
                onClick={() => applyDedupIdsUpdate([], [])}
                className="ui-btn-tactile px-2 py-1 rounded border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-zinc-600 dark:text-zinc-300 hover:text-zinc-950 dark:hover:text-zinc-100 cursor-pointer whitespace-nowrap shrink-0"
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
                className="rounded-lg border border-zinc-200/80 dark:border-zinc-800 bg-zinc-50 dark:bg-[#09090B] divide-y divide-zinc-200/70 dark:divide-zinc-800"
              >
                {otherPresetEntries.map((row) => (
                  <div
                    key={row.id}
                    className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="font-medium text-zinc-800 dark:text-zinc-200 truncate">
                        {row.name}
                      </span>
                      {row.isLegacy && (
                        <span className="text-[11px] text-zinc-400 dark:text-zinc-500">
                          · 历史迁移库
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-4 shrink-0 tabular-nums">
                      <label className="inline-flex items-center gap-1.5 cursor-pointer select-none text-zinc-600 dark:text-zinc-300">
                        <input
                          type="checkbox"
                          checked={passedSet.has(row.id)}
                          onChange={(e) => togglePresetPassedId(row.id, e.target.checked)}
                          className="rounded border-zinc-300 dark:border-zinc-600 accent-zinc-900 dark:accent-zinc-100"
                        />
                        <span>跳过已通过 ({row.passed})</span>
                      </label>
                      <label className="inline-flex items-center gap-1.5 cursor-pointer select-none text-zinc-600 dark:text-zinc-300">
                        <input
                          type="checkbox"
                          checked={rejectedSet.has(row.id)}
                          onChange={(e) => togglePresetRejectedId(row.id, e.target.checked)}
                          className="rounded border-zinc-300 dark:border-zinc-600 accent-zinc-900 dark:accent-zinc-100"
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
        {/* Workflow Handoff Bar */}
        {(onBackToTarget || onRunSimulate || onStartDownload) && (
          <div
            id="ai-workflow-handoff-bar"
            className="pt-3.5 border-t border-zinc-100 dark:border-zinc-800/80 flex flex-wrap items-center justify-between gap-2.5 text-xs"
          >
            <div className="min-w-0 flex items-center gap-2 text-zinc-500 dark:text-zinc-400">
              <span>当前抓取目标：</span>
              <span
                className="font-medium text-zinc-800 dark:text-zinc-200 truncate max-w-[260px] sm:max-w-[360px]"
                title={targetSummaryText || '未配置目标'}
              >
                {targetSummaryText || '未配置目标'}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {onBackToTarget && (
                <button
                  id="btn-ai-back-to-target"
                  type="button"
                  onClick={onBackToTarget}
                  className="ui-btn-tactile inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 hover:bg-zinc-50 dark:hover:bg-zinc-800 text-zinc-700 dark:text-zinc-200 font-medium cursor-pointer whitespace-nowrap"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>返回 X 检索</span>
                </button>
              )}

              {onRunSimulate && (
                <button
                  id="btn-ai-handoff-simulate"
                  type="button"
                  disabled={isTaskRunning}
                  onClick={onRunSimulate}
                  className="ui-btn-tactile inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 hover:bg-zinc-50 dark:hover:bg-zinc-800 text-zinc-700 dark:text-zinc-200 font-medium disabled:opacity-45 cursor-pointer whitespace-nowrap"
                >
                  <FlaskConical className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                  <span>试跑</span>
                </button>
              )}

              {onStartDownload && (
                <button
                  id="btn-ai-handoff-download"
                  type="button"
                  disabled={isTaskRunning}
                  onClick={onStartDownload}
                  className="ui-btn-tactile inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-zinc-900 hover:bg-zinc-800 dark:bg-zinc-100 dark:hover:bg-white text-white dark:text-zinc-950 font-medium disabled:opacity-45 cursor-pointer whitespace-nowrap shadow-xs"
                >
                  <Play className="w-3.5 h-3.5 fill-current" />
                  <span>开始下载</span>
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </section>
  );
};

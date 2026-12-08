import React, { useEffect, useState } from 'react';
import { ChevronDown, Plus, RotateCcw, X } from 'lucide-react';
import {
  DEFAULT_AI_FILTER_PROMPT,
  DEFAULT_AI_FILTER_PROMPT_PRESETS,
  normalizeAiFilterBatchSize,
  normalizeAiFilterMaxImages,
} from '../../ai_model_params';
import type {
  AiFilterErrorPolicy,
  AiFilterPromptPreset,
  SaveOptionsState,
} from '../types/console';
import { CollapsibleBody } from './CollapsibleBody';
import { SelectField } from './SelectField';

interface AiVisionFilterPanelProps {
  saveOpts: SaveOptionsState;
  onUpdateSaveOpts: (patch: Partial<SaveOptionsState>) => void;
  activeModel?: string;
  aiVisionModel?: string;
  aiRejectedCount?: number;
  aiPassedCount?: number;
  onOpenAiFilterHistory?: (tab: 'rejected' | 'passed') => void;
  collapsed: boolean;
  onToggleCollapse: () => void;
  onSetCollapsed: (collapsed: boolean) => void;
  dragHandle?: React.ReactNode;
}

export const AiVisionFilterPanel: React.FC<AiVisionFilterPanelProps> = ({
  saveOpts,
  onUpdateSaveOpts,
  activeModel = '',
  aiVisionModel = '',
  aiRejectedCount = 0,
  aiPassedCount = 0,
  onOpenAiFilterHistory,
  collapsed,
  onToggleCollapse,
  onSetCollapsed,
  dragHandle,
}) => {
  const [batchSizeDraft, setBatchSizeDraft] = useState(() => String(saveOpts.aiFilterBatchSize));
  const [maxImagesDraft, setMaxImagesDraft] = useState(() => String(saveOpts.aiFilterMaxImages));
  const [editingBatchSize, setEditingBatchSize] = useState(false);
  const [editingMaxImages, setEditingMaxImages] = useState(false);
  const [addingPreset, setAddingPreset] = useState(false);
  const [presetNameDraft, setPresetNameDraft] = useState('');
  const [presetPromptDraft, setPresetPromptDraft] = useState('');
  const [presetError, setPresetError] = useState('');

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

  const activePreset = presets.find(
    (p) => p.prompt.trim() === (saveOpts.aiFilterPrompt || '').trim(),
  );
  const effectiveVisionModel = (aiVisionModel || activeModel || '').trim();

  const handleToggleEnabled = (nextEnabled: boolean) => {
    onUpdateSaveOpts({ aiFilterEnabled: nextEnabled });
    if (nextEnabled && collapsed) {
      onSetCollapsed(false);
    }
  };

  const openAddPreset = () => {
    const basePrompt = saveOpts.aiFilterPrompt.trim() || DEFAULT_AI_FILTER_PROMPT;
    setPresetNameDraft('');
    setPresetPromptDraft(basePrompt);
    setPresetError('');
    setAddingPreset(true);
  };

  const handleSaveNewPreset = () => {
    const cleanPrompt = presetPromptDraft.replace(/\r\n/g, '\n').trim().slice(0, 4000);
    if (!cleanPrompt) {
      setPresetError('请输入预设提示词内容');
      return;
    }
    const rawName = presetNameDraft.trim().slice(0, 40);
    const fallbackTitle =
      cleanPrompt.replace(/\s+/g, ' ').slice(0, 10) + (cleanPrompt.length > 10 ? '…' : '');
    const cleanName = rawName || fallbackTitle || `预设 ${presets.length + 1}`;
    const nextPreset: AiFilterPromptPreset = {
      id: `preset-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      name: cleanName,
      prompt: cleanPrompt,
    };
    onUpdateSaveOpts({
      aiFilterPromptPresets: [...presets, nextPreset],
      aiFilterPrompt: cleanPrompt,
    });
    setAddingPreset(false);
    setPresetNameDraft('');
    setPresetPromptDraft('');
    setPresetError('');
  };

  const handleDeletePreset = (id: string) => {
    const next = presets.filter((item) => item.id !== id);
    onUpdateSaveOpts({ aiFilterPromptPresets: next });
  };

  const handleRestoreDefaultPresets = () => {
    const defaults = DEFAULT_AI_FILTER_PROMPT_PRESETS.map((item) => ({ ...item }));
    onUpdateSaveOpts({
      aiFilterPromptPresets: defaults,
      aiFilterPrompt: DEFAULT_AI_FILTER_PROMPT,
    });
  };

  const summaryText = saveOpts.aiFilterEnabled
    ? `已启用 · ${activePreset ? `预设「${activePreset.name}」` : '自定义规则'} · 每次 ${saveOpts.aiFilterMaxImages} 张新图 / 每批 ${saveOpts.aiFilterBatchSize} 张`
    : '已关闭 · 开启后可在下载原图前自动用 AI 识别筛图';

  const isPanelExpanded = saveOpts.aiFilterEnabled && !collapsed;

  return (
    <section
      id="ai-vision-section"
      className={`ui-section-card rounded-xl border border-stone-200/90 dark:border-stone-800 bg-white dark:bg-[#1C1B19] ${
        saveOpts.aiFilterEnabled ? 'p-5 sm:p-6' : 'px-5 py-3.5'
      }`}
    >
      {/* Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-start gap-2 min-w-0">
          {dragHandle}
          {saveOpts.aiFilterEnabled ? (
            <button
              id="btn-collapse-ai-vision"
              type="button"
              onClick={onToggleCollapse}
              aria-expanded={!collapsed}
              className="group flex items-center gap-2 min-w-0 text-left cursor-pointer"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h2 className="text-sm sm:text-base font-semibold tracking-tight text-stone-900 dark:text-stone-100">
                    AI 视觉识图筛选
                  </h2>
                  <ChevronDown
                    className={`w-4 h-4 text-stone-400 group-hover:text-[#C96442] dark:group-hover:text-[#D97757] transition-transform duration-200 shrink-0 ${
                      collapsed ? '-rotate-90' : 'rotate-0'
                    }`}
                  />
                </div>
                {collapsed && (
                  <p className="text-xs text-stone-500 dark:text-stone-400 font-mono truncate mt-0.5 max-w-2xl">
                    {summaryText}
                  </p>
                )}
              </div>
            </button>
          ) : (
            <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5 min-w-0">
              <h2 className="text-sm sm:text-base font-semibold tracking-tight text-stone-900 dark:text-stone-100 whitespace-nowrap">
                AI 视觉识图筛选
              </h2>
              <span className="text-xs text-stone-400 dark:text-stone-500 truncate">
                未开启 · 启用后先压缩送审，命中再下载原图
              </span>
            </div>
          )}
        </div>

        {/* Always-accessible Right Controls */}
        <div
          className="flex flex-wrap items-center gap-2.5"
          onClick={(e) => e.stopPropagation()}
        >
          <button
            id="btn-open-ai-rejected"
            type="button"
            onClick={() => onOpenAiFilterHistory?.('rejected')}
            className="ui-btn-tactile inline-flex items-center gap-1 h-8 px-2.5 rounded-lg border border-stone-200 dark:border-stone-700/80 bg-white dark:bg-[#1C1B19] text-xs text-stone-600 dark:text-stone-300 hover:text-stone-900 dark:hover:text-stone-100 hover:bg-stone-50 dark:hover:bg-stone-800 cursor-pointer whitespace-nowrap shrink-0"
          >
            <span>淘汰库</span>
            <span className="font-mono tabular-nums text-stone-800 dark:text-stone-200">
              {aiRejectedCount}
            </span>
          </button>

          <button
            id="btn-open-ai-passed"
            type="button"
            onClick={() => onOpenAiFilterHistory?.('passed')}
            className="ui-btn-tactile inline-flex items-center gap-1 h-8 px-2.5 rounded-lg border border-stone-200 dark:border-stone-700/80 bg-white dark:bg-[#1C1B19] text-xs text-stone-600 dark:text-stone-300 hover:text-stone-900 dark:hover:text-stone-100 hover:bg-stone-50 dark:hover:bg-stone-800 cursor-pointer whitespace-nowrap shrink-0"
          >
            <span>通过库</span>
            <span className="font-mono tabular-nums text-stone-800 dark:text-stone-200">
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
                ? 'border-[#C96442]/60 dark:border-[#D97757]/60 bg-[#C96442]/10 dark:bg-[#D97757]/15 text-[#B55535] dark:text-[#F0A88D]'
                : 'border-stone-200 dark:border-stone-700/80 bg-stone-50 dark:bg-[#161513] text-stone-600 dark:text-stone-300 hover:border-stone-300 dark:hover:border-stone-600'
            }`}
          >
            <span
              className={`relative inline-flex w-7 h-4 rounded-full transition-colors duration-200 ${
                saveOpts.aiFilterEnabled
                  ? 'bg-[#C96442] dark:bg-[#D97757]'
                  : 'bg-stone-300 dark:bg-stone-700'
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

      {/* Collapsible Workbench Body */}
      <CollapsibleBody open={isPanelExpanded} className="pt-4">
        <div className="pt-4 border-t border-stone-100 dark:border-stone-800 space-y-4 text-xs">
          {saveOpts.aiFilterEnabled && (
            <div className="ui-enter space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 text-stone-500 dark:text-stone-400">
                <span>
                  自动跳过视频/GIF 与已记录图片，只凑够下方数量的新图送审，命中后再下载原图。
                </span>
                <span className="font-mono text-[11px]">
                  {aiVisionModel.trim()
                    ? `专用识图模型: ${aiVisionModel.trim()}`
                    : effectiveVisionModel
                      ? `复用主模型: ${effectiveVisionModel}`
                      : '未配置模型（请先在设置中绑定）'}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label
                    htmlFor="opt-ai-filter-batch-size"
                    className="block text-xs font-medium text-stone-600 dark:text-stone-400 mb-1"
                  >
                    每批并发送审数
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
                    className="w-full h-9 px-2.5 rounded-lg border border-stone-200 dark:border-stone-700/80 bg-stone-50/70 dark:bg-[#161513] text-xs font-mono text-stone-900 dark:text-stone-100 focus:outline-none focus:border-[#C96442] dark:focus:border-[#D97757] transition-colors"
                  />
                </div>

                <div>
                  <label
                    htmlFor="opt-ai-filter-max-images"
                    className="block text-xs font-medium text-stone-600 dark:text-stone-400 mb-1"
                  >
                    每次新增识图数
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
                    title="每次任务要识别多少张未处理过的新图（会自动跳过视频、已下载及 AI 已筛选的图片）"
                    className="w-full h-9 px-2.5 rounded-lg border border-stone-200 dark:border-stone-700/80 bg-stone-50/70 dark:bg-[#161513] text-xs font-mono text-stone-900 dark:text-stone-100 focus:outline-none focus:border-[#C96442] dark:focus:border-[#D97757] transition-colors"
                  />
                </div>

                <div>
                  <label
                    htmlFor="opt-ai-filter-error-policy"
                    className="block text-xs font-medium text-stone-600 dark:text-stone-400 mb-1"
                  >
                    异常 / 拒答策略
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
                      { value: 'skip', label: '跳过不下载（默认，不记入淘汰库）' },
                      { value: 'download', label: '无法判断时仍下载原图' },
                    ]}
                  />
                </div>
              </div>

              <div>
                <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                  <label
                    htmlFor="opt-ai-filter-prompt"
                    className="text-xs font-medium text-stone-700 dark:text-stone-300"
                  >
                    筛选规则提示词（Prompt 可随时修改）
                  </label>
                  <div className="flex items-center gap-3">
                    <button
                      id="btn-add-ai-filter-preset"
                      type="button"
                      onClick={() => (addingPreset ? setAddingPreset(false) : openAddPreset())}
                      className="ui-btn-tactile inline-flex items-center gap-1 text-xs font-medium text-[#C96442] dark:text-[#D97757] hover:opacity-80 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>{addingPreset ? '收起新增' : '新增预设'}</span>
                    </button>
                    <button
                      id="btn-reset-ai-filter-prompt"
                      type="button"
                      onClick={() => onUpdateSaveOpts({ aiFilterPrompt: DEFAULT_AI_FILTER_PROMPT })}
                      className="ui-btn-tactile inline-flex items-center gap-1 text-xs text-stone-500 hover:text-[#C96442] dark:hover:text-[#D97757] cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>恢复默认规则</span>
                    </button>
                  </div>
                </div>

                {/* Saved Prompt Presets Bar */}
                <div className="flex flex-wrap items-center gap-1.5 mb-2">
                  {presets.map((preset) => {
                    const isActive =
                      preset.prompt.trim() === (saveOpts.aiFilterPrompt || '').trim();
                    return (
                      <div
                        key={preset.id}
                        className={`ui-btn-tactile inline-flex items-center rounded-md border text-[11px] ${
                          isActive
                            ? 'border-[#C96442]/70 bg-[#C96442]/10 text-[#C96442] dark:border-[#D97757]/70 dark:bg-[#D97757]/15 dark:text-[#D97757]'
                            : 'border-stone-200 dark:border-stone-700/80 bg-stone-50/70 dark:bg-[#161513] text-stone-700 dark:text-stone-300 hover:border-stone-300 dark:hover:border-stone-600'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => onUpdateSaveOpts({ aiFilterPrompt: preset.prompt })}
                          title={preset.prompt}
                          className="px-2.5 py-1 font-medium cursor-pointer truncate max-w-[180px]"
                        >
                          {preset.name}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeletePreset(preset.id)}
                          aria-label={`删除预设 ${preset.name}`}
                          title={`删除预设「${preset.name}」`}
                          className="pr-1.5 pl-0.5 py-1 text-stone-400 hover:text-rose-600 dark:hover:text-rose-400 cursor-pointer transition-colors"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    );
                  })}
                  {presets.length === 0 && (
                    <div className="inline-flex items-center gap-2 text-[11px] text-stone-400 dark:text-stone-500">
                      <span>暂无预设，可点击「新增预设」保存常用筛选词</span>
                      <button
                        type="button"
                        onClick={handleRestoreDefaultPresets}
                        className="text-stone-500 hover:text-[#C96442] dark:hover:text-[#D97757] underline underline-offset-2 cursor-pointer"
                      >
                        恢复默认预设
                      </button>
                    </div>
                  )}
                </div>

                {/* Inline Add Preset Form */}
                <CollapsibleBody open={addingPreset}>
                  <div className="mb-2.5 p-3 rounded-lg border border-[#C96442]/40 dark:border-[#D97757]/40 bg-stone-50/90 dark:bg-[#161513] space-y-2">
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
                        placeholder="输入预设名称（留空则自动按内容命名）"
                        className="flex-1 min-w-[180px] h-8 px-2.5 rounded-md border border-stone-200 dark:border-stone-700 bg-white dark:bg-[#1C1B19] text-xs text-stone-900 dark:text-stone-100 placeholder:text-stone-400 focus:outline-none focus:border-[#C96442] dark:focus:border-[#D97757]"
                      />
                      <div className="flex items-center gap-1.5">
                        <button
                          id="btn-save-ai-preset"
                          type="button"
                          onClick={handleSaveNewPreset}
                          className="ui-btn-tactile h-8 px-3 rounded-md bg-[#C96442] dark:bg-[#D97757] text-white text-xs font-medium hover:opacity-90 cursor-pointer"
                        >
                          保存并应用
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setAddingPreset(false);
                            setPresetError('');
                          }}
                          className="ui-btn-tactile h-8 px-2.5 rounded-md border border-stone-200 dark:border-stone-700 text-xs text-stone-600 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-stone-800 cursor-pointer"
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
                      placeholder="输入或修改要保存为预设的筛选提示词..."
                      className="ui-scroll w-full px-2.5 py-2 rounded-md border border-stone-200 dark:border-stone-700 bg-white dark:bg-[#1C1B19] text-xs text-stone-900 dark:text-stone-100 placeholder:text-stone-400 leading-relaxed focus:outline-none focus:border-[#C96442] dark:focus:border-[#D97757]"
                    />
                    {presetError && (
                      <p className="text-[11px] text-rose-600 dark:text-rose-400">{presetError}</p>
                    )}
                  </div>
                </CollapsibleBody>

                <textarea
                  id="opt-ai-filter-prompt"
                  rows={3}
                  value={saveOpts.aiFilterPrompt}
                  onChange={(e) => onUpdateSaveOpts({ aiFilterPrompt: e.target.value })}
                  placeholder={DEFAULT_AI_FILTER_PROMPT}
                  className="ui-scroll w-full px-3 py-2.5 rounded-lg border border-stone-200 dark:border-stone-700/80 bg-stone-50/70 dark:bg-[#161513] text-xs text-stone-900 dark:text-stone-100 placeholder:text-stone-400 leading-relaxed focus:outline-none focus:border-[#C96442] dark:focus:border-[#D97757] focus:bg-white dark:focus:bg-[#161513] transition-colors"
                />
              </div>

              {/* Independent AI Dedup Ledgers (single / all / none) */}
              <div className="flex flex-wrap items-center justify-between gap-3 pt-1 text-stone-700 dark:text-stone-300">
                <div className="flex flex-wrap items-center gap-5">
                  <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                    <input
                      id="opt-ai-skip-rejected"
                      type="checkbox"
                      checked={saveOpts.aiFilterSkipRejected}
                      onChange={(e) => onUpdateSaveOpts({ aiFilterSkipRejected: e.target.checked })}
                      className="rounded border-stone-300 dark:border-stone-600 accent-[#C96442] dark:accent-[#D97757]"
                    />
                    <span>跳过 AI 已淘汰图（{aiRejectedCount}）</span>
                  </label>

                  <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                    <input
                      id="opt-ai-skip-passed"
                      type="checkbox"
                      checked={saveOpts.aiFilterSkipPassed}
                      onChange={(e) => onUpdateSaveOpts({ aiFilterSkipPassed: e.target.checked })}
                      className="rounded border-stone-300 dark:border-stone-600 accent-[#C96442] dark:accent-[#D97757]"
                    />
                    <span>跳过 AI 已通过图（{aiPassedCount}）</span>
                  </label>
                </div>

                <div className="flex items-center gap-2 text-xs">
                  <button
                    id="btn-ai-dedup-select-all"
                    type="button"
                    onClick={() =>
                      onUpdateSaveOpts({ aiFilterSkipRejected: true, aiFilterSkipPassed: true })
                    }
                    className="ui-btn-tactile px-2 py-1 rounded border border-stone-200 dark:border-stone-700/80 text-stone-600 dark:text-stone-300 hover:text-stone-900 dark:hover:text-stone-100 cursor-pointer"
                  >
                    全选
                  </button>
                  <button
                    id="btn-ai-dedup-select-none"
                    type="button"
                    onClick={() =>
                      onUpdateSaveOpts({ aiFilterSkipRejected: false, aiFilterSkipPassed: false })
                    }
                    className="ui-btn-tactile px-2 py-1 rounded border border-stone-200 dark:border-stone-700/80 text-stone-600 dark:text-stone-300 hover:text-stone-900 dark:hover:text-stone-100 cursor-pointer"
                  >
                    全不选
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </CollapsibleBody>
    </section>
  );
};

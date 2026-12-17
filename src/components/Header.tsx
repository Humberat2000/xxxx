import React from 'react';
import { Columns2, DownloadCloud, Eye, Languages, Moon, ShieldCheck, Sun } from 'lucide-react';
import type {
  AiModelParams,
  AiReasoningEffort,
  AiVisionModelCatalogItem,
  Platform,
  TgStatus,
} from '../types/console';
import { ModelParamsPopoverButton } from './ModelParamsControl';
import { ModelCascadingPicker, VisionModelCascadingPicker } from './VisionModelCascadingPicker';

export type WorkspaceTab = 'target' | 'ai';

interface HeaderProps {
  activePlatform: Platform;
  tgStatus: TgStatus;
  onLaunchXBrowser: () => void;
  onOpenTgLogin: () => void;
  darkMode: boolean;
  onToggleTheme: () => void;
  activeModel: string;
  modelParams: AiModelParams;
  modelCatalog: AiVisionModelCatalogItem[];
  mainModelSaving: boolean;
  onChangeMainModel: (model: string, effort: AiReasoningEffort) => Promise<void> | void;
  onChangeModelParams: (patch: Partial<AiModelParams>) => void;
  onCommitModelParams: (patch: Partial<AiModelParams>) => void;
  onResetModelParams: () => void;
  aiVisionModel: string;
  aiVisionReasoningEffort: AiReasoningEffort;
  aiVisionModelParams: AiModelParams;
  visionModelSaving: boolean;
  onChangeVisionConfig: (model: string, effort: AiReasoningEffort) => Promise<void> | void;
  onChangeVisionModelParams: (patch: Partial<AiModelParams>) => void;
  onCommitVisionModelParams: (patch: Partial<AiModelParams>) => void;
  onResetVisionModelParams: () => void;
  onOpenModelSettings: () => void;
}

export const Header: React.FC<HeaderProps> = ({
  activePlatform,
  tgStatus,
  onLaunchXBrowser,
  onOpenTgLogin,
  darkMode,
  onToggleTheme,
  activeModel,
  modelParams,
  modelCatalog,
  mainModelSaving,
  onChangeMainModel,
  onChangeModelParams,
  onCommitModelParams,
  onResetModelParams,
  aiVisionModel,
  aiVisionReasoningEffort,
  aiVisionModelParams,
  visionModelSaving,
  onChangeVisionConfig,
  onChangeVisionModelParams,
  onCommitVisionModelParams,
  onResetVisionModelParams,
  onOpenModelSettings,
}) => {
  const effectiveVisionModel = aiVisionModel.trim() || activeModel.trim();

  return (
    <header className="sticky top-0 z-30 shrink-0 border-b border-zinc-200/70 dark:border-zinc-800/75 bg-[#FAFAFB]/92 dark:bg-[#0C0C0F]/92 backdrop-blur-md transition-colors">
      <div className="px-4 sm:px-5 py-2 xl:py-0 xl:min-h-12 flex flex-wrap xl:flex-nowrap items-center justify-between gap-x-4 gap-y-2">
        {/* Zone 1: Clean Single-Line Studio Wordmark */}
        <div className="order-1 flex items-center gap-2.5 min-w-0 shrink-0">
          <div className="w-7 h-7 rounded-lg border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#141418] text-zinc-900 dark:text-zinc-100 flex items-center justify-center shrink-0">
            <DownloadCloud className="w-3.5 h-3.5" />
          </div>
          <h1 className="text-[13px] sm:text-sm font-semibold tracking-tight text-zinc-950 dark:text-zinc-50 whitespace-nowrap truncate">
            X &amp; Telegram 媒体工作台
          </h1>
        </div>

        {/* Zone 2: Translation Model + Vision Model Controls */}
        <div
          id="header-model-controls"
          className="order-3 xl:order-2 w-full xl:w-auto pt-2 xl:pt-0 border-t border-zinc-200/70 dark:border-zinc-800/75 xl:border-t-0 flex flex-wrap items-center justify-start xl:justify-center gap-x-3 gap-y-2 min-w-0"
        >
          {/* Translation Model */}
          <div className="inline-flex items-center gap-1.5 min-w-0">
            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-zinc-500 dark:text-zinc-400 whitespace-nowrap shrink-0">
              <Languages className="w-3.5 h-3.5 text-zinc-400 dark:text-zinc-500 shrink-0" />
              <span>翻译模型</span>
            </span>
            <ModelCascadingPicker
              mode="main"
              idPrefix="main"
              compact
              activeModel={activeModel}
              reasoningEffort={modelParams.grok_reasoning_effort}
              catalog={modelCatalog}
              saving={mainModelSaving}
              onChangeModel={onChangeMainModel}
              onOpenModelSettings={onOpenModelSettings}
            />
            <ModelParamsPopoverButton
              idPrefix="main"
              scopeLabel="翻译模型"
              buttonLabel="参数"
              model={activeModel}
              value={modelParams}
              onChange={onChangeModelParams}
              onCommit={onCommitModelParams}
              onReset={onResetModelParams}
            />
          </div>

          <span
            className="hidden sm:block h-4 w-px bg-zinc-200/90 dark:bg-zinc-800 shrink-0"
            aria-hidden="true"
          />

          {/* Vision Model */}
          <div className="inline-flex items-center gap-1.5 min-w-0">
            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-zinc-500 dark:text-zinc-400 whitespace-nowrap shrink-0">
              <Eye className="w-3.5 h-3.5 text-zinc-400 dark:text-zinc-500 shrink-0" />
              <span>识图模型</span>
            </span>
            <VisionModelCascadingPicker
              mode="vision"
              idPrefix="ai-vision"
              compact
              activeModel={activeModel}
              aiVisionModel={aiVisionModel}
              aiVisionReasoningEffort={aiVisionReasoningEffort}
              catalog={modelCatalog}
              saving={visionModelSaving}
              onChangeVisionModel={onChangeVisionConfig}
              onOpenModelSettings={onOpenModelSettings}
            />
            <ModelParamsPopoverButton
              idPrefix="ai-vision"
              scopeLabel="识图模型"
              buttonLabel="参数"
              model={effectiveVisionModel}
              value={aiVisionModelParams}
              onChange={onChangeVisionModelParams}
              onCommit={onCommitVisionModelParams}
              onReset={onResetVisionModelParams}
            />
          </div>
        </div>

        {/* Zone 3: Primary Utility Action + Theme Switch */}
        <div className="order-2 xl:order-3 flex items-center gap-2 shrink-0">
          {activePlatform === 'x' ? (
            <button
              id="btn-dual-tabs"
              type="button"
              onClick={onLaunchXBrowser}
              className="ui-btn-tactile inline-flex items-center gap-1.5 h-8 px-3.5 rounded-lg text-xs font-medium bg-zinc-900 hover:bg-zinc-800 dark:bg-zinc-100 dark:hover:bg-white text-white dark:text-zinc-950 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Columns2 className="w-3.5 h-3.5" />
              <span>分屏 X</span>
            </button>
          ) : (
            <button
              id="btn-open-tg-login"
              type="button"
              onClick={onOpenTgLogin}
              className="ui-btn-tactile inline-flex items-center gap-1.5 h-8 px-3.5 rounded-lg text-xs font-medium bg-zinc-900 hover:bg-zinc-800 dark:bg-zinc-100 dark:hover:bg-white text-white dark:text-zinc-950 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>{tgStatus.isAuthorized ? '切换账号' : 'TG 登录'}</span>
            </button>
          )}

          <button
            id="btn-toggle-theme"
            type="button"
            onClick={onToggleTheme}
            className="ui-btn-tactile w-8 h-8 rounded-lg text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100 hover:bg-zinc-200/60 dark:hover:bg-zinc-800/70 flex items-center justify-center cursor-pointer shrink-0 transition-colors"
            aria-label="切换主题"
            title="切换主题"
          >
            {darkMode ? (
              <Sun className="w-3.5 h-3.5 text-amber-400" />
            ) : (
              <Moon className="w-3.5 h-3.5" />
            )}
          </button>
        </div>
      </div>
    </header>
  );
};

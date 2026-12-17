import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, ChevronRight, Cpu, KeyRound, Loader2 } from 'lucide-react';
import {
  getModelParamProfile,
  isRemovedMediaModel,
  type AiReasoningEffort,
} from '../../ai_model_params';
import type { AiVisionModelCatalogItem } from '../types/console';
import { detectModelVendor, VendorIcon } from './modals/ModelCombobox';

interface ModelCascadingPickerProps {
  mode?: 'main' | 'vision';
  idPrefix?: string;
  activeModel: string;
  aiVisionModel?: string;
  aiVisionReasoningEffort?: AiReasoningEffort;
  reasoningEffort?: AiReasoningEffort;
  catalog?: AiVisionModelCatalogItem[];
  saving?: boolean;
  onChangeModel?: (nextModel: string, nextEffort: AiReasoningEffort) => Promise<void> | void;
  onChangeVisionModel?: (nextModel: string, nextEffort: AiReasoningEffort) => Promise<void> | void;
  onOpenModelSettings: () => void;
  compact?: boolean;
}

interface MenuCoords {
  left: number;
  width: number;
  top?: number;
  bottom?: number;
  maxHeight: number;
}

interface SubmenuCoords {
  left: number;
  top: number;
  width: number;
}

function buildNormalizedCatalog(
  catalog: AiVisionModelCatalogItem[] | undefined,
): AiVisionModelCatalogItem[] {
  if (!Array.isArray(catalog) || catalog.length === 0) return [];
  const result: AiVisionModelCatalogItem[] = [];
  const seen = new Set<string>();

  for (const item of catalog) {
    if (!item.bound) continue;
    const clean = String(item.model || '').trim();
    if (!clean || isRemovedMediaModel(clean)) continue;
    const low = clean.toLowerCase();
    if (seen.has(low)) continue;
    seen.add(low);
    result.push({ ...item, model: clean });
  }

  return result;
}

export const ModelCascadingPicker: React.FC<ModelCascadingPickerProps> = ({
  mode = 'vision',
  idPrefix,
  activeModel,
  aiVisionModel = '',
  aiVisionReasoningEffort = 'auto',
  reasoningEffort,
  catalog,
  saving = false,
  onChangeModel,
  onChangeVisionModel,
  onOpenModelSettings,
  compact = false,
}) => {
  const isVision = mode === 'vision';
  const resolvedIdPrefix = idPrefix || (isVision ? 'ai-vision' : 'main');
  const currentEffort: AiReasoningEffort = reasoningEffort ?? aiVisionReasoningEffort;

  const [open, setOpen] = useState(false);
  const [menuCoords, setMenuCoords] = useState<MenuCoords | null>(null);
  const [hoveredModel, setHoveredModel] = useState<string>('');
  const [submenuCoords, setSubmenuCoords] = useState<SubmenuCoords | null>(null);

  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const submenuRef = useRef<HTMLDivElement>(null);
  const rowRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const hoverCloseTimerRef = useRef<number | null>(null);

  const catalogItems = useMemo(
    () => buildNormalizedCatalog(catalog),
    [catalog],
  );

  const boundSet = useMemo(
    () => new Set(catalogItems.map((it) => it.model.toLowerCase())),
    [catalogItems],
  );

  const cleanActiveMain = activeModel.trim();
  const isActiveMainBound = Boolean(cleanActiveMain && boundSet.has(cleanActiveMain.toLowerCase()));
  const rawCleanVision = isVision ? aiVisionModel.trim() : '';
  const cleanVision = rawCleanVision && boundSet.has(rawCleanVision.toLowerCase()) ? rawCleanVision : '';
  const isDedicatedVision = isVision && Boolean(cleanVision);
  const rawEffective = isVision ? cleanVision || (isActiveMainBound ? cleanActiveMain : '') : (isActiveMainBound ? cleanActiveMain : '');
  const effectiveModel = rawEffective;
  const effectiveEffortArg: AiReasoningEffort = isVision
    ? isDedicatedVision
      ? currentEffort
      : 'auto'
    : currentEffort;

  const handleSelectModel = onChangeModel || onChangeVisionModel;

  const effectiveProfile = useMemo(
    () =>
      effectiveModel
        ? getModelParamProfile(effectiveModel, effectiveEffortArg, 'json_object')
        : null,
    [effectiveModel, effectiveEffortArg],
  );

  const clearHoverTimer = useCallback(() => {
    if (hoverCloseTimerRef.current !== null) {
      window.clearTimeout(hoverCloseTimerRef.current);
      hoverCloseTimerRef.current = null;
    }
  }, []);

  const scheduleHoverClear = useCallback(() => {
    clearHoverTimer();
    hoverCloseTimerRef.current = window.setTimeout(() => {
      setHoveredModel('');
      setSubmenuCoords(null);
    }, 110);
  }, [clearHoverTimer]);

  const computeMenuCoords = useCallback(() => {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const width = Math.min(340, Math.max(296, window.innerWidth - 24));
    const left = Math.min(Math.max(12, rect.left), Math.max(12, window.innerWidth - width - 12));
    const spaceBelow = Math.max(0, window.innerHeight - rect.bottom - 12);
    const spaceAbove = Math.max(0, rect.top - 12);
    const openUpward = spaceBelow < 260 && spaceAbove > spaceBelow;
    if (openUpward) {
      setMenuCoords({
        left,
        width,
        bottom: window.innerHeight - rect.top + 6,
        maxHeight: Math.min(400, Math.max(200, spaceAbove)),
      });
    } else {
      setMenuCoords({
        left,
        width,
        top: rect.bottom + 6,
        maxHeight: Math.min(400, Math.max(200, spaceBelow)),
      });
    }
  }, []);

  const positionSubmenuForModel = useCallback((modelName: string) => {
    const rowEl = rowRefs.current[modelName];
    const menuEl = menuRef.current;
    if (!rowEl || !menuEl) return;

    const rowRect = rowEl.getBoundingClientRect();
    const menuRect = menuEl.getBoundingClientRect();
    const subWidth = 224;
    const gap = 6;
    const fitsRight = menuRect.right + gap + subWidth <= window.innerWidth - 12;
    const left = fitsRight
      ? menuRect.right + gap
      : Math.max(12, menuRect.left - gap - subWidth);
    const estimatedSubHeight = 250;
    const top = Math.min(
      Math.max(12, rowRect.top - 6),
      Math.max(12, window.innerHeight - estimatedSubHeight - 12),
    );
    setSubmenuCoords({ left, top, width: subWidth });
  }, []);

  const closeMenu = useCallback(() => {
    clearHoverTimer();
    setOpen(false);
    setHoveredModel('');
    setSubmenuCoords(null);
  }, [clearHoverTimer]);

  const openMenu = useCallback(() => {
    computeMenuCoords();
    setOpen(true);
    const initialTarget = effectiveModel;
    if (initialTarget) {
      const matchItem = catalogItems.find(
        (it) => it.available && it.model.toLowerCase() === initialTarget.toLowerCase(),
      );
      if (matchItem) {
        const prof = getModelParamProfile(matchItem.model, 'auto', 'json_object');
        if (prof.reasoningEffort.visible) {
          setHoveredModel(matchItem.model);
          window.requestAnimationFrame(() => {
            positionSubmenuForModel(matchItem.model);
          });
        }
      }
    }
  }, [computeMenuCoords, effectiveModel, catalogItems, positionSubmenuForModel]);

  useEffect(() => {
    if (!open) return;
    const onResize = () => {
      computeMenuCoords();
      if (hoveredModel) positionSubmenuForModel(hoveredModel);
    };
    window.addEventListener('resize', onResize);
    window.addEventListener('scroll', onResize, true);
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('scroll', onResize, true);
    };
  }, [open, hoveredModel, computeMenuCoords, positionSubmenuForModel]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (ev: MouseEvent) => {
      const target = ev.target as Node;
      if (triggerRef.current?.contains(target)) return;
      if (menuRef.current?.contains(target)) return;
      if (submenuRef.current?.contains(target)) return;
      closeMenu();
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        closeMenu();
        triggerRef.current?.focus();
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, closeMenu]);

  useEffect(() => () => clearHoverTimer(), [clearHoverTimer]);

  const handleEnterAvailableRow = (modelName: string) => {
    clearHoverTimer();
    const prof = getModelParamProfile(modelName, 'auto', 'json_object');
    if (!prof.reasoningEffort.visible) {
      setHoveredModel('');
      setSubmenuCoords(null);
      return;
    }
    setHoveredModel(modelName);
    window.requestAnimationFrame(() => {
      positionSubmenuForModel(modelName);
    });
  };

  const selectedModelForCheck = isVision ? cleanVision : cleanActiveMain;

  const handleSelectModelDirect = (modelName: string) => {
    const isSame = selectedModelForCheck.toLowerCase() === modelName.toLowerCase();
    const nextEffort: AiReasoningEffort = isSame ? currentEffort : 'auto';
    closeMenu();
    void handleSelectModel?.(modelName, nextEffort);
  };

  const handleSelectReuseMain = () => {
    closeMenu();
    void handleSelectModel?.('', 'auto');
  };

  const handleSelectEffortTier = (modelName: string, effort: AiReasoningEffort) => {
    closeMenu();
    void handleSelectModel?.(modelName, effort);
  };

  const hoveredProfile = useMemo(() => {
    if (!hoveredModel) return null;
    const isCurrentRow = selectedModelForCheck.toLowerCase() === hoveredModel.toLowerCase();
    return getModelParamProfile(
      hoveredModel,
      isCurrentRow ? currentEffort : 'auto',
      'json_object',
    );
  }, [hoveredModel, selectedModelForCheck, currentEffort]);

  const effectiveEffortDisplay =
    effectiveProfile && effectiveProfile.reasoningEffort.visible
      ? effectiveProfile.reasoningEffort.effective
      : '';

  return (
    <>
      <button
        id={`btn-${resolvedIdPrefix}-model-picker`}
        ref={triggerRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={saving}
        onClick={() => (open ? closeMenu() : openMenu())}
        title={
          effectiveModel
            ? `${effectiveModel}${effectiveEffortDisplay ? ` · ${effectiveEffortDisplay}` : ''}`
            : '选择模型'
        }
        className="ui-btn-tactile inline-flex items-center gap-2 h-8 px-2.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/90 dark:bg-[#0D0D10] hover:bg-zinc-100 dark:hover:bg-zinc-800/80 text-xs text-zinc-800 dark:text-zinc-200 max-w-full cursor-pointer disabled:opacity-60"
      >
        {effectiveModel ? (
          <VendorIcon vendor={detectModelVendor(effectiveModel)} className="w-3.5 h-3.5 shrink-0" />
        ) : (
          <Cpu className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
        )}

        <span
          className={`font-mono font-medium text-zinc-900 dark:text-zinc-100 truncate ${
            compact ? 'max-w-[132px] 2xl:max-w-[184px]' : 'max-w-[180px] sm:max-w-[240px]'
          }`}
        >
          {effectiveModel || '选择模型'}
        </span>

        {effectiveEffortDisplay && (
          <span className="font-mono text-[11px] text-zinc-500 dark:text-zinc-400 shrink-0">
            {effectiveEffortDisplay}
          </span>
        )}

        {saving ? (
          <Loader2 className="w-3.5 h-3.5 text-zinc-400 animate-spin shrink-0" />
        ) : (
          <ChevronDown
            className={`w-3.5 h-3.5 text-zinc-400 shrink-0 transition-transform duration-150 ${
              open ? 'rotate-180 text-zinc-700 dark:text-zinc-200' : ''
            }`}
          />
        )}
      </button>

      {open &&
        menuCoords &&
        createPortal(
          <>
            {/* Primary Model Menu */}
            <div
              ref={menuRef}
              id={`${resolvedIdPrefix}-model-menu`}
              role="menu"
              aria-label={isVision ? '识图专用模型与思考深度' : '当前调用模型与思考深度'}
              onMouseEnter={clearHoverTimer}
              onMouseLeave={scheduleHoverClear}
              style={{
                position: 'fixed',
                left: menuCoords.left,
                width: menuCoords.width,
                top: menuCoords.top,
                bottom: menuCoords.bottom,
                zIndex: 80,
              }}
              className="ui-pop rounded-xl border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#111113] shadow-2xl overflow-hidden flex flex-col"
            >
              {/* Menu Header */}
              <div className="px-3 py-2 border-b border-zinc-100 dark:border-zinc-800/80 bg-zinc-50/80 dark:bg-[#0D0D10] flex items-center justify-between gap-2 shrink-0">
                <span className="text-[11px] font-medium tracking-wide text-zinc-500 dark:text-zinc-400">
                  Model
                </span>
              </div>

              {/* Scrollable Model List */}
              <div
                style={{ maxHeight: Math.max(150, menuCoords.maxHeight - 82) }}
                className="ui-scroll overflow-y-auto p-1.5 space-y-0.5"
              >
                {isVision && isActiveMainBound && (
                  <button
                    type="button"
                    role="menuitem"
                    onMouseEnter={() => {
                      clearHoverTimer();
                      setHoveredModel('');
                      setSubmenuCoords(null);
                    }}
                    onClick={handleSelectReuseMain}
                    className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-left text-xs transition-colors cursor-pointer ${
                      !isDedicatedVision
                        ? 'bg-zinc-100 dark:bg-zinc-800/90 text-zinc-950 dark:text-zinc-50 font-medium'
                        : 'text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100/80 dark:hover:bg-zinc-800/60'
                    }`}
                  >
                    <div className="min-w-0 flex items-center gap-2">
                      <VendorIcon
                        vendor={detectModelVendor(cleanActiveMain)}
                        className="w-3.5 h-3.5 shrink-0"
                      />
                      <span className="truncate">
                        同翻译模型
                        <span className="ml-1.5 font-mono text-[11px] text-zinc-500 dark:text-zinc-400">
                          {cleanActiveMain}
                        </span>
                      </span>
                    </div>
                    {!isDedicatedVision && (
                      <Check className="w-3.5 h-3.5 text-zinc-900 dark:text-zinc-100 shrink-0" />
                    )}
                  </button>
                )}

                {catalogItems.length === 0 && (
                  <div className="px-3 py-5 text-center space-y-2">
                    <p className="text-xs text-zinc-500 dark:text-zinc-400">暂无已绑定 API 的模型</p>
                  </div>
                )}

                {catalogItems.map((item) => {
                  const isActiveRow =
                    selectedModelForCheck.toLowerCase() === item.model.toLowerCase();
                  const isHovered = hoveredModel.toLowerCase() === item.model.toLowerCase();
                  const rowProfile = getModelParamProfile(
                    item.model,
                    isActiveRow ? currentEffort : 'auto',
                    'json_object',
                  );
                  const rowEffortLabel = rowProfile.reasoningEffort.visible
                    ? isActiveRow
                      ? rowProfile.reasoningEffort.effective
                      : rowProfile.reasoningEffort.defaultValue ?? rowProfile.reasoningEffort.effective
                    : '';

                  if (!item.available) {
                    return (
                      <button
                        key={item.model}
                        type="button"
                        role="menuitem"
                        onMouseEnter={() => {
                          clearHoverTimer();
                          setHoveredModel('');
                          setSubmenuCoords(null);
                        }}
                        onClick={() => {
                          closeMenu();
                          onOpenModelSettings();
                        }}
                        className="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-left text-xs text-zinc-400 dark:text-zinc-500 opacity-65 hover:opacity-95 hover:bg-zinc-50 dark:hover:bg-zinc-900/60 transition-colors cursor-pointer"
                      >
                        <div className="min-w-0 flex items-center gap-2">
                          <VendorIcon
                            vendor={detectModelVendor(item.model)}
                            className="w-3.5 h-3.5 shrink-0 grayscale opacity-70"
                          />
                          <span className="font-mono truncate">{item.model}</span>
                        </div>
                        <span className="text-[11px] text-zinc-400 dark:text-zinc-500 shrink-0">
                          {item.reason || '未绑定'}
                        </span>
                      </button>
                    );
                  }

                  return (
                    <div
                      key={item.model}
                      ref={(el) => {
                        rowRefs.current[item.model] = el;
                      }}
                      onMouseEnter={() => handleEnterAvailableRow(item.model)}
                      className={`group flex items-center rounded-lg transition-colors ${
                        isActiveRow || isHovered
                          ? 'bg-zinc-100 dark:bg-zinc-800/90 text-zinc-950 dark:text-zinc-50'
                          : 'text-zinc-800 dark:text-zinc-200 hover:bg-zinc-100/80 dark:hover:bg-zinc-800/70'
                      }`}
                    >
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => handleSelectModelDirect(item.model)}
                        onKeyDown={(e) => {
                          if (e.key === 'ArrowRight' && rowProfile.reasoningEffort.visible) {
                            e.preventDefault();
                            handleEnterAvailableRow(item.model);
                          }
                        }}
                        className="flex-1 min-w-0 flex items-center gap-2 px-2.5 py-2 text-left text-xs cursor-pointer"
                      >
                        <VendorIcon
                          vendor={detectModelVendor(item.model)}
                          className="w-3.5 h-3.5 shrink-0"
                        />
                        <span className="font-mono font-medium truncate">{item.model}</span>
                        {rowEffortLabel && (
                          <span className="font-mono text-[11px] text-zinc-500 dark:text-zinc-400 shrink-0">
                            {rowEffortLabel}
                          </span>
                        )}
                      </button>

                      <div className="flex items-center pr-1.5 gap-1 shrink-0">
                        {isActiveRow && (
                          <Check className="w-3.5 h-3.5 text-zinc-900 dark:text-zinc-100 shrink-0" />
                        )}
                        {rowProfile.reasoningEffort.visible && (
                          <button
                            type="button"
                            aria-label={`选择 ${item.model} 思考深度`}
                            onClick={(e) => {
                              e.stopPropagation();
                              handleEnterAvailableRow(item.model);
                            }}
                            className="p-1 rounded text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer"
                          >
                            <ChevronRight className="w-3.5 h-3.5 shrink-0" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Bottom Footer Action */}
              <div className="p-1.5 border-t border-zinc-100 dark:border-zinc-800/80 bg-zinc-50/60 dark:bg-[#0D0D10] shrink-0">
                <button
                  type="button"
                  role="menuitem"
                  onMouseEnter={() => {
                    clearHoverTimer();
                    setHoveredModel('');
                    setSubmenuCoords(null);
                  }}
                  onClick={() => {
                    closeMenu();
                    onOpenModelSettings();
                  }}
                  className="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-xs text-zinc-600 dark:text-zinc-300 hover:text-zinc-950 dark:hover:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800/70 transition-colors cursor-pointer"
                >
                  <span className="inline-flex items-center gap-2">
                    <KeyRound className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                    <span>管理 API 与密钥</span>
                  </span>
                  <ChevronRight className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                </button>
              </div>
            </div>

            {/* Secondary Cascading Thinking Effort Flyout */}
            {hoveredModel &&
              hoveredProfile &&
              hoveredProfile.reasoningEffort.visible &&
              submenuCoords && (
                <div
                  ref={submenuRef}
                  id={`${resolvedIdPrefix}-effort-submenu`}
                  role="menu"
                  aria-label={`${hoveredModel} Thinking effort`}
                  onMouseEnter={clearHoverTimer}
                  onMouseLeave={scheduleHoverClear}
                  style={{
                    position: 'fixed',
                    left: submenuCoords.left,
                    top: submenuCoords.top,
                    width: submenuCoords.width,
                    zIndex: 81,
                  }}
                  className="ui-pop rounded-xl border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#111113] shadow-2xl overflow-hidden"
                >
                  <div className="px-3 py-2 border-b border-zinc-100 dark:border-zinc-800/80 bg-zinc-50/80 dark:bg-[#0D0D10]">
                    <span className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                      Thinking effort
                    </span>
                  </div>

                  <div className="p-1.5 space-y-0.5">
                    {hoveredProfile.reasoningEffort.options.map((tier) => {
                      const isCurrentModel =
                        selectedModelForCheck.toLowerCase() === hoveredModel.toLowerCase();
                      const isChecked = isCurrentModel
                        ? hoveredProfile.reasoningEffort.effective === tier
                        : tier === hoveredProfile.reasoningEffort.defaultValue;
                      const isDefault = tier === hoveredProfile.reasoningEffort.defaultValue;

                      return (
                        <button
                          key={tier}
                          type="button"
                          role="menuitemradio"
                          aria-checked={isChecked}
                          onClick={() => handleSelectEffortTier(hoveredModel, tier)}
                          className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-left text-xs transition-colors cursor-pointer ${
                            isCurrentModel && hoveredProfile.reasoningEffort.effective === tier
                              ? 'bg-zinc-100 dark:bg-zinc-800/90 text-zinc-950 dark:text-zinc-50 font-medium'
                              : 'text-zinc-800 dark:text-zinc-200 hover:bg-zinc-100/80 dark:hover:bg-zinc-800/70'
                          }`}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="font-mono">{tier}</span>
                            {isDefault && (
                              <span className="text-[11px] text-zinc-400 dark:text-zinc-500">
                                默认
                              </span>
                            )}
                            {tier === 'none' && (
                              <span className="text-[11px] text-zinc-400 dark:text-zinc-500">
                                关闭思考
                              </span>
                            )}
                          </div>
                          {isCurrentModel && hoveredProfile.reasoningEffort.effective === tier && (
                            <Check className="w-3.5 h-3.5 text-zinc-900 dark:text-zinc-100 shrink-0" />
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
          </>,
          document.body,
        )}
    </>
  );
};

export const VisionModelCascadingPicker = ModelCascadingPicker;

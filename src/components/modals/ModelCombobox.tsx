import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Cpu, Plus, RotateCcw, Search, Trash2, X } from 'lucide-react';

import { DEFAULT_AI_MODELS } from '../../../ai_model_params';

export { DEFAULT_AI_MODELS };

export type ModelVendorId = 'anthropic' | 'deepseek' | 'google' | 'openai' | 'xai' | 'other';

export interface ModelCatalogGroup {
  vendor: ModelVendorId;
  label: string;
  shortLabel: string;
  aliases: string[];
  models: string[];
}

const VENDOR_META: Array<{
  vendor: ModelVendorId;
  label: string;
  shortLabel: string;
  aliases: string[];
}> = [
  { vendor: 'anthropic', label: 'Anthropic · Claude', shortLabel: 'Claude', aliases: ['anthropic', 'claude'] },
  { vendor: 'deepseek', label: 'DeepSeek', shortLabel: 'DeepSeek', aliases: ['deepseek'] },
  { vendor: 'google', label: 'Google · Gemini', shortLabel: 'Gemini', aliases: ['google', 'gemini'] },
  { vendor: 'openai', label: 'OpenAI · GPT', shortLabel: 'OpenAI', aliases: ['openai', 'gpt', 'chatgpt'] },
  { vendor: 'xai', label: 'xAI · Grok', shortLabel: 'xAI', aliases: ['xai', 'grok'] },
  { vendor: 'other', label: '其他', shortLabel: '其他', aliases: ['other', 'custom'] },
];

export function detectModelVendor(modelName: string): ModelVendorId | null {
  const q = modelName.trim().toLowerCase();
  if (!q) return null;
  if (q.startsWith('claude') || q.includes('anthropic')) return 'anthropic';
  if (q.startsWith('deepseek')) return 'deepseek';
  if (q.startsWith('gemini') || q.includes('google')) return 'google';
  if (q.startsWith('gpt') || q.startsWith('o1') || q.startsWith('o3') || q.startsWith('o4') || q.includes('openai')) {
    return 'openai';
  }
  if (q.startsWith('grok') || q.includes('xai')) return 'xai';
  return 'other';
}

export function groupModelsByVendor(models: string[]): ModelCatalogGroup[] {
  const buckets = new Map<ModelVendorId, string[]>();
  const seen = new Set<string>();
  for (const raw of models) {
    const cleaned = String(raw || '').trim();
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const vendor = detectModelVendor(cleaned) || 'other';
    const arr = buckets.get(vendor) || [];
    arr.push(cleaned);
    buckets.set(vendor, arr);
  }

  return VENDOR_META.map((meta) => ({
    ...meta,
    models: buckets.get(meta.vendor) || [],
  })).filter((g) => g.models.length > 0);
}

const GEMINI_STAR_PATH =
  'M20.616 10.835a14.147 14.147 0 01-4.45-3.001 14.111 14.111 0 01-3.678-6.452.503.503 0 00-.975 0 14.134 14.134 0 01-3.679 6.452 14.155 14.155 0 01-4.45 3.001c-.65.28-1.318.505-2.002.678a.502.502 0 000 .975c.684.172 1.35.397 2.002.677a14.147 14.147 0 014.45 3.001 14.112 14.112 0 013.679 6.453.502.502 0 00.975 0c.172-.685.397-1.351.677-2.003a14.145 14.145 0 013.001-4.45 14.113 14.113 0 016.453-3.678.503.503 0 000-.975 13.245 13.245 0 01-2.003-.678z';

export const VendorIcon: React.FC<{ vendor: ModelVendorId | null; className?: string }> = ({
  vendor,
  className = 'w-4 h-4 shrink-0',
}) => {
  const gradId = useId();

  if (vendor === 'anthropic') {
    return (
      <svg viewBox="0 0 24 24" className={className} fill="none" aria-hidden="true">
        <path
          fill="#D97757"
          fillRule="nonzero"
          d="M4.709 15.955l4.72-2.647.08-.23-.08-.128H9.2l-.79-.048-2.698-.073-2.339-.097-2.266-.122-.571-.121L0 11.784l.055-.352.48-.321.686.06 1.52.103 2.278.158 1.652.097 2.449.255h.389l.055-.157-.134-.098-.103-.097-2.358-1.596-2.552-1.688-1.336-.972-.724-.491-.364-.462-.158-1.008.656-.722.881.06.225.061.893.686 1.908 1.476 2.491 1.833.365.304.145-.103.019-.073-.164-.274-1.355-2.446-1.446-2.49-.644-1.032-.17-.619a2.97 2.97 0 01-.104-.729L6.283.134 6.696 0l.996.134.42.364.62 1.414 1.002 2.229 1.555 3.03.456.898.243.832.091.255h.158V9.01l.128-1.706.237-2.095.23-2.695.08-.76.376-.91.747-.492.584.28.48.685-.067.444-.286 1.851-.559 2.903-.364 1.942h.212l.243-.242.985-1.306 1.652-2.064.73-.82.85-.904.547-.431h1.033l.76 1.129-.34 1.166-1.064 1.347-.881 1.142-1.264 1.7-.79 1.36.073.11.188-.02 2.856-.606 1.543-.28 1.841-.315.833.388.091.395-.328.807-1.969.486-2.309.462-3.439.813-.042.03.049.061 1.549.146.662.036h1.622l3.02.225.79.522.474.638-.079.485-1.215.62-1.64-.389-3.829-.91-1.312-.329h-.182v.11l1.093 1.068 2.006 1.81 2.509 2.33.127.578-.322.455-.34-.049-2.205-1.657-.851-.747-1.926-1.62h-.128v.17l.444.649 2.345 3.521.122 1.08-.17.353-.608.213-.668-.122-1.374-1.925-1.415-2.167-1.143-1.943-.14.08-.674 7.254-.316.37-.729.28-.607-.461-.322-.747.322-1.476.389-1.924.315-1.53.286-1.9.17-.632-.012-.042-.14.018-1.434 1.967-2.18 2.945-1.726 1.845-.414.164-.717-.37.067-.662.401-.589 2.388-3.036 1.44-1.882.93-1.086-.006-.158h-.055L4.132 18.56l-1.13.146-.487-.456.061-.746.231-.243 1.908-1.312-.006.006z"
        />
      </svg>
    );
  }

  if (vendor === 'deepseek') {
    return (
      <svg viewBox="0 0 24 24" className={className} fill="none" aria-hidden="true">
        <path
          fill="#4D6BFE"
          d="M23.748 4.482c-.254-.124-.364.113-.512.234-.051.039-.094.09-.137.136-.372.397-.806.657-1.373.626-.829-.046-1.537.214-2.163.848-.133-.782-.575-1.248-1.247-1.548-.352-.156-.708-.311-.955-.65-.172-.241-.219-.51-.305-.774-.055-.16-.11-.323-.293-.35-.2-.031-.278.136-.356.276-.313.572-.434 1.202-.422 1.84.027 1.436.633 2.58 1.838 3.393.137.093.172.187.129.323-.082.28-.18.552-.266.833-.055.179-.137.217-.329.14a5.526 5.526 0 01-1.736-1.18c-.857-.828-1.631-1.742-2.597-2.458a11.365 11.365 0 00-.689-.471c-.985-.957.13-1.743.388-1.836.27-.098.093-.432-.779-.428-.872.004-1.67.295-2.687.684a3.055 3.055 0 01-.465.137 9.597 9.597 0 00-2.883-.102c-1.885.21-3.39 1.102-4.497 2.623C.082 8.606-.231 10.684.152 12.85c.403 2.284 1.569 4.175 3.36 5.653 1.858 1.533 3.997 2.284 6.438 2.14 1.482-.085 3.133-.284 4.994-1.86.47.234.962.327 1.78.397.63.059 1.236-.03 1.705-.128.735-.156.684-.837.419-.961-2.155-1.004-1.682-.595-2.113-.926 1.096-1.296 2.746-2.642 3.392-7.003.05-.347.007-.565 0-.845-.004-.17.035-.237.23-.256a4.173 4.173 0 001.545-.475c1.396-.763 1.96-2.015 2.093-3.517.02-.23-.004-.467-.247-.588zM11.581 18c-2.089-1.642-3.102-2.183-3.52-2.16-.392.024-.321.471-.235.763.09.288.207.486.371.739.114.167.192.416-.113.603-.673.416-1.842-.14-1.897-.167-1.361-.802-2.5-1.86-3.301-3.307-.774-1.393-1.224-2.887-1.298-4.482-.02-.386.093-.522.477-.592a4.696 4.696 0 011.529-.039c2.132.312 3.946 1.265 5.468 2.774.868.86 1.525 1.887 2.202 2.891.72 1.066 1.494 2.082 2.48 2.914.348.292.625.514.891.677-.802.09-2.14.11-3.054-.614zm1-6.44a.306.306 0 01.415-.287.302.302 0 01.2.288.306.306 0 01-.31.307.303.303 0 01-.304-.308zm3.11 1.596c-.2.081-.399.151-.59.16a1.245 1.245 0 01-.798-.254c-.274-.23-.47-.358-.552-.758a1.73 1.73 0 01.016-.588c.07-.327-.008-.537-.239-.727-.187-.156-.426-.199-.688-.199a.559.559 0 01-.254-.078c-.11-.054-.2-.19-.114-.358.028-.054.16-.186.192-.21.356-.202.767-.136 1.146.016.352.144.618.408 1.001.782.391.451.462.576.685.914.176.265.336.537.445.848.067.195-.019.354-.25.452z"
        />
      </svg>
    );
  }

  if (vendor === 'google') {
    const g0 = `${gradId}-0`;
    const g1 = `${gradId}-1`;
    const g2 = `${gradId}-2`;
    return (
      <svg viewBox="0 0 24 24" className={className} fill="none" aria-hidden="true">
        <path d={GEMINI_STAR_PATH} fill="#3186FF" />
        <path d={GEMINI_STAR_PATH} fill={`url(#${g0})`} />
        <path d={GEMINI_STAR_PATH} fill={`url(#${g1})`} />
        <path d={GEMINI_STAR_PATH} fill={`url(#${g2})`} />
        <defs>
          <linearGradient id={g0} x1="7" x2="11" y1="15.5" y2="12" gradientUnits="userSpaceOnUse">
            <stop stopColor="#08B962" />
            <stop offset="1" stopColor="#08B962" stopOpacity="0" />
          </linearGradient>
          <linearGradient id={g1} x1="8" x2="11.5" y1="5.5" y2="11" gradientUnits="userSpaceOnUse">
            <stop stopColor="#F94543" />
            <stop offset="1" stopColor="#F94543" stopOpacity="0" />
          </linearGradient>
          <linearGradient id={g2} x1="3.5" x2="17.5" y1="13.5" y2="12" gradientUnits="userSpaceOnUse">
            <stop stopColor="#FABC12" />
            <stop offset="0.46" stopColor="#FABC12" stopOpacity="0" />
          </linearGradient>
        </defs>
      </svg>
    );
  }

  if (vendor === 'openai') {
    return (
      <svg
        viewBox="0 0 24 24"
        className={`${className} text-zinc-900 dark:text-zinc-100`}
        fill="currentColor"
        fillRule="evenodd"
        aria-hidden="true"
      >
        <path d="M9.205 8.658v-2.26c0-.19.072-.333.238-.428l4.543-2.616c.619-.357 1.356-.523 2.117-.523 2.854 0 4.662 2.212 4.662 4.566 0 .167 0 .357-.024.547l-4.71-2.759a.797.797 0 00-.856 0l-5.97 3.473zm10.609 8.8V12.06c0-.333-.143-.57-.429-.737l-5.97-3.473 1.95-1.118a.433.433 0 01.476 0l4.543 2.617c1.309.76 2.189 2.378 2.189 3.948 0 1.808-1.07 3.473-2.76 4.163zM7.802 12.703l-1.95-1.142c-.167-.095-.239-.238-.239-.428V5.899c0-2.545 1.95-4.472 4.591-4.472 1 0 1.927.333 2.712.928L8.23 5.067c-.285.166-.428.404-.428.737v6.898zM12 15.128l-2.795-1.57v-3.33L12 8.658l2.795 1.57v3.33L12 15.128zm1.796 7.23c-1 0-1.927-.332-2.712-.927l4.686-2.712c.285-.166.428-.404.428-.737v-6.898l1.974 1.142c.167.095.238.238.238.428v5.233c0 2.545-1.974 4.472-4.614 4.472zm-5.637-5.303l-4.544-2.617c-1.308-.761-2.188-2.378-2.188-3.948A4.482 4.482 0 014.21 6.327v5.423c0 .333.143.571.428.738l5.947 3.449-1.95 1.118a.432.432 0 01-.476 0zm-.262 3.9c-2.688 0-4.662-2.021-4.662-4.519 0-.19.024-.38.047-.57l4.686 2.71c.286.167.571.167.856 0l5.97-3.448v2.26c0 .19-.07.333-.237.428l-4.543 2.616c-.619.357-1.356.523-2.117.523zm5.899 2.83a5.947 5.947 0 005.827-4.756C22.287 18.339 24 15.84 24 13.296c0-1.665-.713-3.282-1.998-4.448.119-.5.19-.999.19-1.498 0-3.401-2.759-5.947-5.946-5.947-.642 0-1.26.095-1.88.31A5.962 5.962 0 0010.205 0a5.947 5.947 0 00-5.827 4.757C1.713 5.447 0 7.945 0 10.49c0 1.666.713 3.283 1.998 4.448-.119.5-.19 1-.19 1.499 0 3.401 2.759 5.946 5.946 5.946.642 0 1.26-.095 1.88-.309a5.96 5.96 0 004.162 1.713z" />
      </svg>
    );
  }

  if (vendor === 'xai') {
    return (
      <svg
        viewBox="0 0 24 24"
        className={`${className} text-zinc-900 dark:text-zinc-100`}
        fill="currentColor"
        fillRule="evenodd"
        aria-hidden="true"
      >
        <path d="M6.469 8.776L16.512 23h-4.464L2.005 8.776H6.47zm-.004 7.9l2.233 3.164L6.467 23H2l4.465-6.324zM22 2.582V23h-3.659V7.764L22 2.582zM22 1l-9.952 14.095-2.233-3.163L17.533 1H22z" />
      </svg>
    );
  }

  return <Cpu className={`${className} text-zinc-400 dark:text-zinc-500`} aria-hidden="true" />;
};

interface DropdownPos {
  left: number;
  width: number;
  top?: number;
  bottom?: number;
  maxHeight: number;
}

function useAnchoredPortalPosition(
  anchorRef: React.RefObject<HTMLElement | null>,
  open: boolean,
  preferredMaxHeight = 320,
  preferredMinWidth = 300,
) {
  const [pos, setPos] = useState<DropdownPos | null>(null);

  const update = useCallback(() => {
    const el = anchorRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const spaceBelow = Math.max(0, window.innerHeight - rect.bottom - 12);
    const spaceAbove = Math.max(0, rect.top - 12);
    const openUpward = spaceBelow < 220 && spaceAbove > spaceBelow;
    const width = Math.min(window.innerWidth - 24, Math.max(rect.width, preferredMinWidth));
    const left = Math.max(12, Math.min(rect.left, window.innerWidth - width - 12));

    if (openUpward) {
      setPos({
        left,
        width,
        bottom: window.innerHeight - rect.top + 6,
        maxHeight: Math.min(preferredMaxHeight, Math.max(160, spaceAbove)),
      });
    } else {
      setPos({
        left,
        width,
        top: rect.bottom + 6,
        maxHeight: Math.min(preferredMaxHeight, Math.max(160, spaceBelow)),
      });
    }
  }, [anchorRef, preferredMaxHeight, preferredMinWidth]);

  return { pos, update };
}

function matchesSegmentPrefix(model: string, q: string): boolean {
  const lower = model.toLowerCase();
  if (lower.startsWith(q)) return true;
  return lower.split(/[-.]/).some((seg) => seg.startsWith(q));
}

function filterGroupsByQuery(groups: ModelCatalogGroup[], rawQuery: string): ModelCatalogGroup[] {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return groups;

  const prefixGroups = groups
    .map((group) => {
      const vendorPrefix = group.aliases.some((alias) => alias.startsWith(q));
      const matched = group.models.filter((m) => matchesSegmentPrefix(m, q));
      return {
        ...group,
        models: matched.length > 0 ? matched : vendorPrefix ? group.models : [],
      };
    })
    .filter((g) => g.models.length > 0);

  if (prefixGroups.length > 0) return prefixGroups;

  const normalizedQ = q.replace(/\./g, '-');
  return groups
    .map((group) => {
      const vendorMatched =
        group.label.toLowerCase().includes(q) || group.aliases.some((alias) => alias.includes(q));
      const matched = group.models.filter((m) => {
        const lm = m.toLowerCase();
        return lm.includes(q) || lm.replace(/\./g, '-').includes(normalizedQ);
      });
      return {
        ...group,
        models: matched.length > 0 ? matched : vendorMatched ? group.models : [],
      };
    })
    .filter((g) => g.models.length > 0);
}

interface BoundKeyInfo {
  id: string;
  name: string;
  groupName?: string;
}

interface ModelComboboxProps {
  id?: string;
  value: string;
  onChange: (nextValue: string) => void;
  boundModels: string[];
  bindingByModel?: Record<string, BoundKeyInfo>;
  placeholder?: string;
}

export const ModelCombobox: React.FC<ModelComboboxProps> = ({
  id = 'cfg-grok-model',
  value,
  onChange,
  boundModels,
  bindingByModel,
  placeholder = '请选择模型',
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const [open, setOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  const { pos, update: updateDropdownPosition } = useAnchoredPortalPosition(containerRef, open, 340);

  const trimmedValue = value.trim();
  const activeVendor = useMemo(() => detectModelVendor(trimmedValue), [trimmedValue]);
  const activeBinding = trimmedValue ? bindingByModel?.[trimmedValue.toLowerCase()] : undefined;

  const allGroups = useMemo(() => groupModelsByVendor(boundModels), [boundModels]);
  const filteredGroups = useMemo(() => filterGroupsByQuery(allGroups, searchQuery), [allGroups, searchQuery]);

  useEffect(() => {
    if (!open) return;
    updateDropdownPosition();
    const focusTimer = window.setTimeout(() => {
      searchInputRef.current?.focus();
    }, 20);

    const onOutsideMouseDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (containerRef.current?.contains(target)) return;
      if (dropdownRef.current?.contains(target)) return;
      setOpen(false);
      setSearchQuery('');
    };

    const onViewportChange = (e: Event) => {
      if (e.type === 'scroll' && dropdownRef.current?.contains(e.target as Node)) {
        return;
      }
      updateDropdownPosition();
    };

    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
        setSearchQuery('');
      }
    };

    document.addEventListener('mousedown', onOutsideMouseDown);
    document.addEventListener('keydown', onEsc, true);
    window.addEventListener('resize', onViewportChange);
    window.addEventListener('scroll', onViewportChange, true);
    return () => {
      window.clearTimeout(focusTimer);
      document.removeEventListener('mousedown', onOutsideMouseDown);
      document.removeEventListener('keydown', onEsc, true);
      window.removeEventListener('resize', onViewportChange);
      window.removeEventListener('scroll', onViewportChange, true);
    };
  }, [open, updateDropdownPosition]);

  const handleSelectModel = (model: string) => {
    onChange(model);
    setOpen(false);
    setSearchQuery('');
  };

  const dropdownMenu =
    open && pos
      ? createPortal(
          <div
            ref={dropdownRef}
            role="listbox"
            style={{
              position: 'fixed',
              left: `${pos.left}px`,
              width: `${pos.width}px`,
              top: pos.top !== undefined ? `${pos.top}px` : undefined,
              bottom: pos.bottom !== undefined ? `${pos.bottom}px` : undefined,
              maxHeight: `${pos.maxHeight}px`,
              zIndex: 80,
            }}
            className="ui-pop flex flex-col rounded-xl border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#111113] shadow-2xl overflow-hidden"
          >
            {boundModels.length > 0 && (
              <div className="p-2.5 border-b border-zinc-200/70 dark:border-zinc-800/80 bg-zinc-50/75 dark:bg-[#0D0D10] shrink-0">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-zinc-400 dark:text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    ref={searchInputRef}
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        const first = filteredGroups[0]?.models[0];
                        if (first) {
                          e.preventDefault();
                          handleSelectModel(first);
                        }
                      }
                    }}
                    placeholder="筛选模型或厂商"
                    className="w-full pl-8 pr-7 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#09090B] font-mono text-xs text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus:outline-none focus:border-zinc-900 dark:focus:border-zinc-400 focus:ring-2 focus:ring-zinc-900/10 dark:focus:ring-zinc-100/10"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery('')}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            )}

            <div className="ui-scroll overflow-y-auto divide-y divide-zinc-200/70 dark:divide-zinc-800/70 flex-1">
              {boundModels.length === 0 ? (
                <div className="p-5 text-center text-xs text-zinc-500 dark:text-zinc-400">
                  暂无已绑定模型
                </div>
              ) : filteredGroups.length > 0 ? (
                filteredGroups.map((group) => (
                  <div key={group.vendor} className="py-1.5">
                    <div className="px-3.5 py-1.5 flex items-center justify-between text-xs font-medium text-zinc-500 dark:text-zinc-400 bg-zinc-50/95 dark:bg-[#111113]/95 sticky top-0 z-10">
                      <span className="inline-flex items-center gap-2">
                        <VendorIcon vendor={group.vendor} className="w-3.5 h-3.5" />
                        <span>{group.label}</span>
                      </span>
                      <span className="tabular-nums text-zinc-400 dark:text-zinc-500">{group.models.length}</span>
                    </div>
                    <div className="px-1.5 pt-0.5 space-y-0.5">
                      {group.models.map((model) => {
                        const selected = trimmedValue.toLowerCase() === model.toLowerCase();
                        const boundKey = bindingByModel?.[model.toLowerCase()];
                        const routeLabel = boundKey
                          ? boundKey.groupName
                            ? `${boundKey.groupName} · ${boundKey.name}`
                            : boundKey.name
                          : '';
                        return (
                          <button
                            key={model}
                            type="button"
                            role="option"
                            aria-selected={selected}
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => handleSelectModel(model)}
                            className={`w-full px-2.5 py-2 rounded-lg text-left font-mono text-xs flex items-center justify-between gap-3 cursor-pointer transition-colors ${
                              selected
                                ? 'bg-zinc-900/8 dark:bg-zinc-100/12 text-zinc-950 dark:text-zinc-50 font-semibold'
                                : 'text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100/70 dark:hover:bg-zinc-800/50'
                            }`}
                          >
                            <span className="inline-flex items-center gap-2 min-w-0">
                              <VendorIcon vendor={group.vendor} className="w-3.5 h-3.5 shrink-0" />
                              <span className="truncate">{model}</span>
                            </span>
                            <span className="inline-flex items-center gap-2 shrink-0">
                              {routeLabel && (
                                <span className="font-sans text-xs text-zinc-500 dark:text-zinc-400 max-w-[180px] truncate">
                                  {routeLabel}
                                </span>
                              )}
                              {selected && <Check className="w-3.5 h-3.5 text-zinc-900 dark:text-zinc-100 shrink-0" />}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))
              ) : (
                <div className="p-4 text-xs text-zinc-500 dark:text-zinc-400 flex items-center justify-between gap-2">
                  <span className="truncate">
                    无匹配模型：<strong className="font-mono text-zinc-900 dark:text-zinc-100">{searchQuery.trim()}</strong>
                  </span>
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => setSearchQuery('')}
                    className="ui-btn-tactile px-2.5 py-1 rounded-md text-xs border border-zinc-200 dark:border-zinc-700 bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 text-zinc-700 dark:text-zinc-200 cursor-pointer shrink-0"
                  >
                    显示全部
                  </button>
                </div>
              )}
            </div>
          </div>,
          document.body,
        )
      : null;

  return (
    <div ref={containerRef} className="relative">
      <button
        id={id}
        type="button"
        role="combobox"
        aria-expanded={open}
        onClick={() => {
          setSearchQuery('');
          setOpen((prev) => !prev);
        }}
        className="ui-btn-tactile w-full h-10 px-3.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#09090B] text-left flex items-center justify-between gap-3 hover:border-zinc-300 dark:hover:border-zinc-700 focus:outline-none focus:border-zinc-900 dark:focus:border-zinc-400 focus:ring-2 focus:ring-zinc-900/10 dark:focus:ring-zinc-100/10 cursor-pointer transition-colors"
      >
        <span className="inline-flex items-center gap-2.5 min-w-0 flex-1">
          <VendorIcon vendor={activeVendor} className="w-4 h-4 shrink-0" />
          {trimmedValue ? (
            <span className="font-mono text-[13px] text-zinc-900 dark:text-zinc-100 truncate">{trimmedValue}</span>
          ) : (
            <span className="text-[13px] text-zinc-400 dark:text-zinc-500 truncate">{placeholder}</span>
          )}
        </span>

        <span className="inline-flex items-center gap-2 shrink-0">
          {activeBinding && (
            <span className="hidden sm:inline text-xs text-zinc-500 dark:text-zinc-400 max-w-[180px] truncate">
              {activeBinding.groupName ? `${activeBinding.groupName} · ${activeBinding.name}` : activeBinding.name}
            </span>
          )}
          <ChevronDown className={`w-4 h-4 text-zinc-400 dark:text-zinc-500 transition-transform ${open ? 'rotate-180' : ''}`} />
        </span>
      </button>

      {dropdownMenu}
    </div>
  );
};

interface KeyModelBindingPickerProps {
  keyId: string;
  keyName: string;
  groupName?: string;
  models: string[];
  boundModels: string[];
  bindingByModel: Record<string, BoundKeyInfo>;
  onToggleModel: (modelName: string) => void;
  onToggleVendorModels: (vendorModels: string[]) => void;
  onAddModel: (modelName: string) => void;
  onDeleteModel?: (modelName: string) => void;
  onResetDefaultModels?: () => void;
}

type BindingFilterTab = 'all' | 'bound' | ModelVendorId;

export const KeyModelBindingPicker: React.FC<KeyModelBindingPickerProps> = ({
  keyId,
  keyName,
  groupName,
  models,
  boundModels,
  bindingByModel,
  onToggleModel,
  onToggleVendorModels,
  onAddModel,
  onDeleteModel,
  onResetDefaultModels,
}) => {
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [activeVendorTab, setActiveVendorTab] = useState<BindingFilterTab>('all');
  const [search, setSearch] = useState('');
  const [newModelInput, setNewModelInput] = useState('');

  const boundSet = useMemo(() => new Set(boundModels.map((m) => m.toLowerCase())), [boundModels]);
  const allGroups = useMemo(() => groupModelsByVendor(models), [models]);

  const visibleGroups = useMemo(() => {
    const q = search.trim();
    if (q) {
      return filterGroupsByQuery(allGroups, q);
    }
    if (activeVendorTab === 'all') {
      return allGroups;
    }
    if (activeVendorTab === 'bound') {
      return allGroups
        .map((g) => ({
          ...g,
          models: g.models.filter((m) => boundSet.has(m.toLowerCase())),
        }))
        .filter((g) => g.models.length > 0);
    }
    return allGroups.filter((g) => g.vendor === activeVendorTab);
  }, [allGroups, activeVendorTab, search, boundSet]);

  useEffect(() => {
    if (!open) return;
    const focusTimer = window.setTimeout(() => {
      searchInputRef.current?.focus();
    }, 30);

    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
      }
    };

    document.addEventListener('keydown', onEsc, true);
    return () => {
      window.clearTimeout(focusTimer);
      document.removeEventListener('keydown', onEsc, true);
    };
  }, [open]);

  const handleOpenPicker = (e: React.MouseEvent) => {
    e.stopPropagation();
    setSearch('');
    setActiveVendorTab('all');
    setOpen(true);
  };

  const handleAddAndBind = () => {
    const cleaned = newModelInput.trim();
    if (!cleaned || /\s/.test(cleaned)) return;
    onAddModel(cleaned);
    if (!boundSet.has(cleaned.toLowerCase())) {
      onToggleModel(cleaned);
    }
    setNewModelInput('');
  };

  const scopeTitle = groupName ? `${groupName} · ${keyName || '当前 Key'}` : keyName || '当前 Key';
  const trimmedNewModel = newModelInput.trim();
  const canAddModel = Boolean(trimmedNewModel && !/\s/.test(trimmedNewModel));

  return (
    <>
      <button
        type="button"
        onClick={handleOpenPicker}
        className="ui-btn-tactile inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 hover:bg-zinc-50 dark:hover:bg-zinc-800 text-zinc-700 dark:text-zinc-200 text-xs font-medium whitespace-nowrap cursor-pointer shrink-0 transition-colors"
      >
        <Plus className="w-3.5 h-3.5 text-zinc-700 dark:text-zinc-300" />
        <span>绑定模型</span>
      </button>

      {open &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`绑定模型 ${scopeTitle}`}
            onClick={(e) => {
              if (e.target === e.currentTarget) setOpen(false);
            }}
            className="ui-modal-backdrop fixed inset-0 z-[90] flex items-center justify-center p-3 sm:p-5 bg-zinc-950/40 backdrop-blur-[1px]"
          >
            <div className="ui-pop w-[min(700px,calc(100vw-24px))] h-[min(540px,84vh)] flex flex-col rounded-2xl border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#111113] shadow-2xl overflow-hidden">
              {/* Header */}
              <div className="px-4 py-3 border-b border-zinc-200/80 dark:border-zinc-800 bg-zinc-50/75 dark:bg-[#0D0D10] flex items-center justify-between gap-3 shrink-0">
                <div className="flex items-center gap-2 min-w-0">
                  <h4 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 whitespace-nowrap">
                    绑定模型
                  </h4>
                  <span className="text-zinc-300 dark:text-zinc-700" aria-hidden="true">·</span>
                  <span className="text-xs text-zinc-500 dark:text-zinc-400 truncate">
                    {scopeTitle}
                  </span>
                  <span className="text-zinc-300 dark:text-zinc-700" aria-hidden="true">·</span>
                  <span className="text-xs text-zinc-500 dark:text-zinc-400 tabular-nums whitespace-nowrap">
                    已选 {boundModels.length}
                  </span>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {onResetDefaultModels && (
                    <button
                      type="button"
                      onClick={onResetDefaultModels}
                      title="恢复预设默认模型列表"
                      className="ui-btn-tactile inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-xs text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer whitespace-nowrap transition-colors"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>恢复默认</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setOpen(false)}
                    aria-label="关闭绑定模型弹窗"
                    className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-200/60 dark:hover:bg-zinc-800 cursor-pointer transition-colors"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Body: Left Vendor Navigation Rail + Right 2-Column Model Grid */}
              <div className="flex-1 min-h-0 flex flex-col sm:flex-row">
                {/* Vendor Filter Rail */}
                <aside className="sm:w-40 shrink-0 border-b sm:border-b-0 sm:border-r border-zinc-200/80 dark:border-zinc-800 bg-zinc-50/60 dark:bg-[#0D0D10] p-2 flex sm:flex-col gap-1 overflow-x-auto sm:overflow-y-auto ui-scroll">
                  <button
                    type="button"
                    onClick={() => {
                      setSearch('');
                      setActiveVendorTab('all');
                    }}
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-medium flex items-center justify-between gap-2 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                      !search.trim() && activeVendorTab === 'all'
                        ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950 shadow-xs'
                        : 'text-zinc-600 dark:text-zinc-300 hover:bg-zinc-200/60 dark:hover:bg-zinc-800/60'
                    }`}
                  >
                    <span>全部</span>
                    <span className="font-mono text-[11px] tabular-nums opacity-75">{models.length}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setSearch('');
                      setActiveVendorTab('bound');
                    }}
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-medium flex items-center justify-between gap-2 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                      !search.trim() && activeVendorTab === 'bound'
                        ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950 shadow-xs'
                        : 'text-zinc-600 dark:text-zinc-300 hover:bg-zinc-200/60 dark:hover:bg-zinc-800/60'
                    }`}
                  >
                    <span>已绑定</span>
                    <span className="font-mono text-[11px] tabular-nums opacity-75">{boundModels.length}</span>
                  </button>

                  <div className="hidden sm:block my-1 border-t border-zinc-200/80 dark:border-zinc-800/80" />

                  {allGroups.map((g) => {
                    const boundInGroup = g.models.filter((m) => boundSet.has(m.toLowerCase())).length;
                    const active = !search.trim() && activeVendorTab === g.vendor;
                    return (
                      <button
                        key={g.vendor}
                        type="button"
                        onClick={() => {
                          setSearch('');
                          setActiveVendorTab(g.vendor);
                        }}
                        className={`px-2.5 py-1.5 rounded-lg text-xs font-medium flex items-center justify-between gap-2 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                          active
                            ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950 shadow-xs'
                            : 'text-zinc-600 dark:text-zinc-300 hover:bg-zinc-200/60 dark:hover:bg-zinc-800/60'
                        }`}
                      >
                        <span className="inline-flex items-center gap-1.5 min-w-0">
                          <VendorIcon vendor={g.vendor} className="w-3.5 h-3.5 shrink-0" />
                          <span className="truncate">{g.shortLabel}</span>
                        </span>
                        <span className="font-mono text-[11px] tabular-nums opacity-75">
                          {boundInGroup > 0 ? `${boundInGroup}/${g.models.length}` : g.models.length}
                        </span>
                      </button>
                    );
                  })}
                </aside>

                {/* Right Panel: Search + Model Checklist */}
                <div className="flex-1 min-w-0 min-h-0 flex flex-col bg-white dark:bg-[#111113]">
                  <div className="px-3.5 py-2.5 border-b border-zinc-200/70 dark:border-zinc-800/80 shrink-0">
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-zinc-400 dark:text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        ref={searchInputRef}
                        type="text"
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                        placeholder="搜索模型或厂商..."
                        className="w-full h-8 pl-8 pr-7 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-[#09090B] text-xs font-mono text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus:outline-none focus:bg-white dark:focus:bg-[#09090B] focus:border-zinc-900 dark:focus:border-zinc-400 focus:ring-2 focus:ring-zinc-900/10 dark:focus:ring-zinc-100/10"
                      />
                      {search && (
                        <button
                          type="button"
                          onClick={() => setSearch('')}
                          aria-label="清空搜索"
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200 cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="ui-scroll flex-1 overflow-y-auto px-3.5 py-3 space-y-4">
                    {visibleGroups.length > 0 ? (
                      visibleGroups.map((group) => {
                        const fullVendorGroup = allGroups.find((g) => g.vendor === group.vendor) || group;
                        const allInThisKey = fullVendorGroup.models.every((m) =>
                          boundSet.has(m.toLowerCase()),
                        );
                        const boundInGroup = fullVendorGroup.models.filter((m) =>
                          boundSet.has(m.toLowerCase()),
                        ).length;

                        return (
                          <div key={group.vendor} className="space-y-2">
                            <div className="flex items-center justify-between gap-2 pb-1 border-b border-zinc-100 dark:border-zinc-800/80">
                              <span className="inline-flex items-center gap-2 text-xs font-medium text-zinc-600 dark:text-zinc-300">
                                <VendorIcon vendor={group.vendor} className="w-3.5 h-3.5" />
                                <span>{group.label}</span>
                                <span className="font-mono text-[11px] tabular-nums text-zinc-400 dark:text-zinc-500">
                                  {boundInGroup > 0
                                    ? `${boundInGroup}/${fullVendorGroup.models.length}`
                                    : fullVendorGroup.models.length}
                                </span>
                              </span>

                              {!search.trim() && activeVendorTab !== 'bound' && (
                                <button
                                  type="button"
                                  onClick={() => onToggleVendorModels(fullVendorGroup.models)}
                                  className="text-[11px] text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100 cursor-pointer transition-colors"
                                >
                                  {allInThisKey ? '取消全选' : '全选该厂商'}
                                </button>
                              )}
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                              {group.models.map((model) => {
                                const lower = model.toLowerCase();
                                const owner = bindingByModel[lower];
                                const isMine = owner?.id === keyId;
                                const isOther = Boolean(owner && owner.id !== keyId);
                                const otherLabel = owner
                                  ? owner.groupName
                                    ? `${owner.groupName} · ${owner.name}`
                                    : owner.name
                                  : '';

                                return (
                                  <div
                                    key={model}
                                    className={`group flex items-center justify-between gap-1 rounded-lg border pr-1 transition-colors ${
                                      isMine
                                        ? 'border-zinc-900/80 dark:border-zinc-200/80 bg-zinc-900/5 dark:bg-zinc-100/10 text-zinc-950 dark:text-zinc-50'
                                        : 'border-zinc-200/80 dark:border-zinc-800 bg-white dark:bg-[#0D0D10] text-zinc-700 dark:text-zinc-200 hover:border-zinc-300 dark:hover:border-zinc-700 hover:bg-zinc-50/80 dark:hover:bg-zinc-800/40'
                                    }`}
                                  >
                                    <button
                                      type="button"
                                      onClick={() => onToggleModel(model)}
                                      title={isOther ? `当前已绑至 ${otherLabel}，点击改绑到当前 Key` : model}
                                      className="flex-1 min-w-0 px-2.5 py-2 text-left flex items-center justify-between gap-2 cursor-pointer"
                                    >
                                      <span className="inline-flex items-center gap-2 min-w-0">
                                        <span
                                          className={`w-3.5 h-3.5 rounded flex items-center justify-center border shrink-0 transition-colors ${
                                            isMine
                                              ? 'border-zinc-900 bg-zinc-900 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-950'
                                              : 'border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950'
                                          }`}
                                          aria-hidden="true"
                                        >
                                          {isMine && <Check className="w-2.5 h-2.5 stroke-[2.75]" />}
                                        </span>
                                        <span className="font-mono text-xs truncate">{model}</span>
                                      </span>

                                      {isOther && (
                                        <span className="font-sans text-[11px] text-amber-600 dark:text-amber-400 max-w-[96px] truncate shrink-0">
                                          {otherLabel}
                                        </span>
                                      )}
                                    </button>

                                    {onDeleteModel && (
                                      <button
                                        type="button"
                                        onMouseDown={(e) => e.preventDefault()}
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          onDeleteModel(model);
                                        }}
                                        title={`从模型列表删除 ${model}`}
                                        aria-label={`删除模型 ${model}`}
                                        className="p-1 rounded-md text-zinc-400 opacity-0 group-hover:opacity-100 focus:opacity-100 hover:text-rose-600 dark:hover:text-rose-400 cursor-pointer shrink-0 transition-opacity"
                                      >
                                        <Trash2 className="w-3 h-3" />
                                      </button>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        );
                      })
                    ) : (
                      <div className="py-12 text-center text-xs text-zinc-400 dark:text-zinc-500">
                        {activeVendorTab === 'bound' && !search.trim()
                          ? '当前 Key 暂未绑定模型，请在左侧切换厂商或下方添加。'
                          : '未找到匹配的模型'}
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* Footer: Add Custom Model + Done */}
              <div className="px-4 py-2.5 border-t border-zinc-200/80 dark:border-zinc-800 bg-zinc-50/75 dark:bg-[#0D0D10] flex flex-wrap sm:flex-nowrap items-center justify-between gap-2.5 shrink-0">
                <div className="flex items-center gap-2 flex-1 min-w-[220px]">
                  <input
                    type="text"
                    value={newModelInput}
                    onChange={(e) => setNewModelInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        e.stopPropagation();
                        handleAddAndBind();
                      }
                    }}
                    placeholder="输入自定义模型名（如 claude-sonnet-4-6）"
                    className="flex-1 min-w-0 h-8 px-3 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#09090B] font-mono text-xs text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus:outline-none focus:border-zinc-900 dark:focus:border-zinc-400 focus:ring-2 focus:ring-zinc-900/10 dark:focus:ring-zinc-100/10"
                  />
                  <button
                    type="button"
                    onClick={handleAddAndBind}
                    disabled={!canAddModel}
                    className="ui-btn-tactile inline-flex items-center gap-1 h-8 px-3 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-zinc-700 dark:text-zinc-200 disabled:opacity-40 text-xs font-medium cursor-pointer whitespace-nowrap shrink-0 transition-colors"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>添加并绑定</span>
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="ui-btn-tactile h-8 px-4 rounded-lg bg-zinc-900 hover:bg-zinc-800 dark:bg-zinc-100 dark:hover:bg-white text-white dark:text-zinc-950 text-xs font-medium cursor-pointer whitespace-nowrap shrink-0 shadow-xs transition-colors"
                >
                  完成
                </button>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
};

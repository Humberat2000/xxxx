import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Cpu, Plus, RotateCcw, Search, Trash2, X } from 'lucide-react';

export type ModelVendorId = 'anthropic' | 'deepseek' | 'google' | 'openai' | 'xai' | 'other';

export interface ModelCatalogGroup {
  vendor: ModelVendorId;
  label: string;
  shortLabel: string;
  aliases: string[];
  models: string[];
}

export const DEFAULT_AI_MODELS: string[] = [
  'claude-fable-5',
  'claude-fable-5-1',
  'claude-fable-5-2',
  'claude-opus-4-6',
  'claude-opus-4-7',
  'claude-opus-4-8',
  'claude-opus-5',
  'claude-opus-5-5',
  'claude-sonnet-4-6',
  'claude-sonnet-5',
  'claude-sonnet-5-5',
  'deepseek-v4.1-flash',
  'deepseek-v4.1-flash-1017',
  'gemini-4-carbon',
  'gemini-4-hydrogen',
  'gemini-4-neon',
  'gpt-5.6-sol',
  'gpt-5.6-terra',
  'gpt-6-astra',
  'gpt-6-sol',
  'gpt-6.1-sol',
  'gpt-6.1-terra',
  'gpt-6.2-astra',
  'gpt-6.2-sol',
  'gpt-image-2',
  'gpt-image-2.5',
  'gpt-image-2.5-flare',
  'gpt-image-2.5-sunburst',
  'gpt-image-2.6',
  'gpt-image-2.6-flare',
  'gpt-image-2.6-sunburst',
  'grok-4.5',
  'grok-4.6',
  'grok-4.7',
  'grok-imagine-image',
  'grok-imagine-image-2.0',
  'grok-imagine-video',
  'grok-imagine-video-1.5',
];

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
  { vendor: 'other', label: '自定义 · 其他模型', shortLabel: '其他', aliases: ['other', 'custom'] },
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
        className={`${className} text-slate-900 dark:text-slate-100`}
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
        className={`${className} text-slate-900 dark:text-slate-100`}
        fill="currentColor"
        fillRule="evenodd"
        aria-hidden="true"
      >
        <path d="M6.469 8.776L16.512 23h-4.464L2.005 8.776H6.47zm-.004 7.9l2.233 3.164L6.467 23H2l4.465-6.324zM22 2.582V23h-3.659V7.764L22 2.582zM22 1l-9.952 14.095-2.233-3.163L17.533 1H22z" />
      </svg>
    );
  }

  return <Cpu className={`${className} text-slate-400`} aria-hidden="true" />;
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
  preferredMaxHeight = 300,
) {
  const [pos, setPos] = useState<DropdownPos | null>(null);

  const update = useCallback(() => {
    const el = anchorRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const spaceBelow = Math.max(0, window.innerHeight - rect.bottom - 12);
    const spaceAbove = Math.max(0, rect.top - 12);
    const openUpward = spaceBelow < 220 && spaceAbove > spaceBelow;
    const width = Math.max(rect.width, 280);
    const left = Math.min(rect.left, Math.max(12, window.innerWidth - width - 12));

    if (openUpward) {
      setPos({
        left,
        width: rect.width >= 280 ? rect.width : width,
        bottom: window.innerHeight - rect.top + 6,
        maxHeight: Math.min(preferredMaxHeight, Math.max(150, spaceAbove)),
      });
    } else {
      setPos({
        left,
        width: rect.width >= 280 ? rect.width : width,
        top: rect.bottom + 6,
        maxHeight: Math.min(preferredMaxHeight, Math.max(150, spaceBelow)),
      });
    }
  }, [anchorRef, preferredMaxHeight]);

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
  placeholder = '请选择已绑定到 Key 的模型',
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const [open, setOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  const { pos, update: updateDropdownPosition } = useAnchoredPortalPosition(containerRef, open, 320);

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
        setOpen(false);
        setSearchQuery('');
      }
    };

    document.addEventListener('mousedown', onOutsideMouseDown);
    document.addEventListener('keydown', onEsc);
    window.addEventListener('resize', onViewportChange);
    window.addEventListener('scroll', onViewportChange, true);
    return () => {
      window.clearTimeout(focusTimer);
      document.removeEventListener('mousedown', onOutsideMouseDown);
      document.removeEventListener('keydown', onEsc);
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
            className="flex flex-col rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden"
          >
            {boundModels.length > 0 && (
              <div className="p-2 border-b border-slate-100 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-800/70 shrink-0">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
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
                    placeholder="筛选已绑定的模型或厂商（如 ge / grok / claude）"
                    className="w-full pl-8 pr-7 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-[11px] focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery('')}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </div>
              </div>
            )}

            <div className="overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 flex-1">
              {boundModels.length === 0 ? (
                <div className="p-4 text-center text-xs text-slate-500 dark:text-slate-400 space-y-1">
                  <div className="font-medium text-slate-700 dark:text-slate-200">暂无已绑定 Key 的模型</div>
                  <div className="text-[11px] text-slate-400 dark:text-slate-500">
                    请先在下方「API 地址分组 → Key 窗口」点击「选择 / 绑定模型」进行绑定。
                  </div>
                </div>
              ) : filteredGroups.length > 0 ? (
                filteredGroups.map((group) => (
                  <div key={group.vendor} className="py-1">
                    <div className="px-3 py-1.5 flex items-center justify-between text-[11px] font-semibold text-slate-500 dark:text-slate-400 bg-slate-50/95 dark:bg-slate-800/90 sticky top-0 z-10 backdrop-blur-xs">
                      <span className="inline-flex items-center gap-1.5">
                        <VendorIcon vendor={group.vendor} className="w-3.5 h-3.5" />
                        <span>{group.label}</span>
                      </span>
                      <span className="text-[10px] font-normal text-slate-400">{group.models.length} 个已绑</span>
                    </div>
                    <div className="p-1 space-y-0.5">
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
                            className={`w-full px-2.5 py-1.5 rounded-lg text-left font-mono text-xs flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                              selected
                                ? 'bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-200 font-semibold'
                                : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                            }`}
                          >
                            <span className="inline-flex items-center gap-2 min-w-0">
                              <VendorIcon vendor={group.vendor} className="w-3.5 h-3.5 shrink-0" />
                              <span className="truncate">{model}</span>
                            </span>
                            <span className="inline-flex items-center gap-1.5 shrink-0">
                              {routeLabel && (
                                <span className="px-1.5 py-0.5 rounded bg-emerald-100/80 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 font-sans text-[10px] font-medium max-w-[180px] truncate">
                                  {routeLabel}
                                </span>
                              )}
                              {selected && <Check className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" />}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))
              ) : (
                <div className="p-3 text-xs text-slate-500 dark:text-slate-400 flex items-center justify-between gap-2">
                  <span className="truncate">
                    已绑定模型中无匹配：<strong className="font-mono text-slate-700 dark:text-slate-200">{searchQuery.trim()}</strong>
                  </span>
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => setSearchQuery('')}
                    className="px-2 py-1 rounded-md text-[11px] bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 cursor-pointer shrink-0"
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
        className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-left flex items-center justify-between gap-2 hover:border-slate-300 dark:hover:border-slate-600 focus:outline-none focus:ring-2 focus:ring-indigo-500/40 cursor-pointer"
      >
        <span className="inline-flex items-center gap-2 min-w-0 flex-1">
          <VendorIcon vendor={activeVendor} className="w-4 h-4 shrink-0" />
          {trimmedValue ? (
            <span className="font-mono text-xs text-slate-800 dark:text-slate-100 truncate">{trimmedValue}</span>
          ) : (
            <span className="text-xs text-slate-400 dark:text-slate-500 truncate">{placeholder}</span>
          )}
        </span>

        <span className="inline-flex items-center gap-1.5 shrink-0">
          {activeBinding && (
            <span className="hidden sm:inline-flex px-1.5 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 text-[10px] font-medium max-w-[180px] truncate">
              {activeBinding.groupName ? `${activeBinding.groupName} · ${activeBinding.name}` : activeBinding.name}
            </span>
          )}
          <ChevronDown className={`w-3.5 h-3.5 text-slate-400 transition-transform ${open ? 'rotate-180' : ''}`} />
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
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [newModelInput, setNewModelInput] = useState('');

  const { pos, update } = useAnchoredPortalPosition(triggerRef, open, 360);

  const boundSet = useMemo(() => new Set(boundModels.map((m) => m.toLowerCase())), [boundModels]);
  const allGroups = useMemo(() => groupModelsByVendor(models), [models]);
  const filteredGroups = useMemo(() => filterGroupsByQuery(allGroups, search), [allGroups, search]);

  useEffect(() => {
    if (!open) return;
    update();

    const onOutsideMouseDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target)) return;
      if (popoverRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onViewportChange = (e: Event) => {
      if (e.type === 'scroll' && popoverRef.current?.contains(e.target as Node)) return;
      update();
    };
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };

    document.addEventListener('mousedown', onOutsideMouseDown);
    document.addEventListener('keydown', onEsc);
    window.addEventListener('resize', onViewportChange);
    window.addEventListener('scroll', onViewportChange, true);
    return () => {
      document.removeEventListener('mousedown', onOutsideMouseDown);
      document.removeEventListener('keydown', onEsc);
      window.removeEventListener('resize', onViewportChange);
      window.removeEventListener('scroll', onViewportChange, true);
    };
  }, [open, update]);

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

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setOpen((prev) => !prev);
        }}
        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-indigo-200 dark:border-indigo-800 bg-indigo-50/80 dark:bg-indigo-950/40 hover:bg-indigo-100 dark:hover:bg-indigo-900/50 text-indigo-700 dark:text-indigo-300 text-[11px] font-medium cursor-pointer shrink-0"
      >
        <Plus className="w-3 h-3" />
        <span>选择 / 绑定模型</span>
      </button>

      {open &&
        pos &&
        createPortal(
          <div
            ref={popoverRef}
            style={{
              position: 'fixed',
              left: `${pos.left}px`,
              width: `${Math.max(pos.width, 350)}px`,
              top: pos.top !== undefined ? `${pos.top}px` : undefined,
              bottom: pos.bottom !== undefined ? `${pos.bottom}px` : undefined,
              maxHeight: `${pos.maxHeight}px`,
              zIndex: 90,
            }}
            className="flex flex-col rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden"
          >
            <div className="p-2.5 border-b border-slate-100 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-800/70 space-y-2 shrink-0">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-200 truncate">
                  为「{scopeTitle}」绑定模型（单模型仅归属 1 个 Key）
                </span>
                <div className="flex items-center gap-1 shrink-0">
                  {onResetDefaultModels && (
                    <button
                      type="button"
                      onClick={onResetDefaultModels}
                      title="恢复预设默认模型列表"
                      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[10px] text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>恢复默认</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setOpen(false)}
                    className="p-1 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="搜索模型名称或厂商（如 ge / grok / gpt）"
                  className="w-full pl-8 pr-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] font-mono focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
                />
              </div>

              <div className="flex flex-wrap items-center gap-1">
                {allGroups.map((g) => {
                  const allInThisKey = g.models.every((m) => boundSet.has(m.toLowerCase()));
                  return (
                    <button
                      key={g.vendor}
                      type="button"
                      onClick={() => onToggleVendorModels(g.models)}
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-medium border cursor-pointer transition-colors ${
                        allInThisKey
                          ? 'bg-indigo-600 border-indigo-600 text-white'
                          : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      <VendorIcon vendor={g.vendor} className="w-3 h-3" />
                      <span>{allInThisKey ? `已全选 ${g.shortLabel}` : `全选 ${g.shortLabel}`}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
              {filteredGroups.length > 0 ? (
                filteredGroups.map((group) => (
                  <div key={group.vendor} className="py-1">
                    <div className="px-3 py-1 flex items-center justify-between text-[10px] font-semibold text-slate-500 dark:text-slate-400 bg-slate-50/95 dark:bg-slate-800/90 sticky top-0 z-10">
                      <span className="inline-flex items-center gap-1.5">
                        <VendorIcon vendor={group.vendor} className="w-3 h-3" />
                        <span>{group.label}</span>
                      </span>
                      <span>{group.models.length}</span>
                    </div>
                    <div className="p-1 space-y-0.5">
                      {group.models.map((model) => {
                        const lower = model.toLowerCase();
                        const owner = bindingByModel[lower];
                        const isMine = owner?.id === keyId;
                        const isOther = Boolean(owner && owner.id !== keyId);
                        const otherLabel = owner
                          ? owner.groupName
                            ? `${owner.groupName}·${owner.name}`
                            : owner.name
                          : '';
                        return (
                          <div
                            key={model}
                            className={`group flex items-center justify-between gap-1 rounded-lg pr-1 transition-colors ${
                              isMine
                                ? 'bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-200 font-semibold'
                                : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => onToggleModel(model)}
                              className="flex-1 min-w-0 px-2.5 py-1.5 text-left font-mono text-[11px] flex items-center justify-between gap-2 cursor-pointer"
                            >
                              <span className="inline-flex items-center gap-2 min-w-0">
                                <VendorIcon vendor={group.vendor} className="w-3.5 h-3.5 shrink-0" />
                                <span className="truncate">{model}</span>
                              </span>
                              <span className="inline-flex items-center gap-1.5 shrink-0">
                                {isMine ? (
                                  <span className="inline-flex items-center gap-1 text-[10px] font-sans text-indigo-600 dark:text-indigo-300">
                                    <Check className="w-3 h-3" />
                                    <span>已绑定</span>
                                  </span>
                                ) : isOther ? (
                                  <span className="px-1.5 py-0.5 rounded bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 font-sans text-[10px] max-w-[150px] truncate">
                                    已绑 {otherLabel} · 改绑
                                  </span>
                                ) : (
                                  <span className="font-sans text-[10px] text-slate-400">未绑定</span>
                                )}
                              </span>
                            </button>
                            {onDeleteModel && (
                              <button
                                type="button"
                                onMouseDown={(e) => e.preventDefault()}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onDeleteModel(model);
                                }}
                                title={`从模型库中删除 ${model}`}
                                aria-label={`删除模型 ${model}`}
                                className="p-1 rounded-md text-slate-400 opacity-50 group-hover:opacity-100 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/50 cursor-pointer shrink-0"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))
              ) : (
                <div className="p-3 text-center text-[11px] text-slate-400">未找到匹配模型</div>
              )}
            </div>

            <div className="p-2 border-t border-slate-100 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-800/70 flex items-center gap-1.5 shrink-0">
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
                placeholder="新增模型到列表并绑定到此 Key"
                className="flex-1 min-w-0 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-[11px] focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
              />
              <button
                type="button"
                onClick={handleAddAndBind}
                disabled={!newModelInput.trim() || /\s/.test(newModelInput.trim())}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 text-white text-[11px] font-medium cursor-pointer shrink-0"
              >
                <Plus className="w-3 h-3" />
                <span>添加并绑定</span>
              </button>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
};


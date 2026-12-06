import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Cpu, X } from 'lucide-react';

export type ModelVendorId = 'anthropic' | 'deepseek' | 'google' | 'openai' | 'xai';

export interface ModelCatalogGroup {
  vendor: ModelVendorId;
  label: string;
  aliases: string[];
  models: string[];
}

export const MODEL_CATALOG_GROUPS: ModelCatalogGroup[] = [
  {
    vendor: 'anthropic',
    label: 'Anthropic · Claude',
    aliases: ['anthropic', 'claude'],
    models: [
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
    ],
  },
  {
    vendor: 'deepseek',
    label: 'DeepSeek',
    aliases: ['deepseek'],
    models: ['deepseek-v4.1-flash', 'deepseek-v4.1-flash-1017'],
  },
  {
    vendor: 'google',
    label: 'Google · Gemini',
    aliases: ['google', 'gemini'],
    models: ['gemini-4-carbon', 'gemini-4-hydrogen', 'gemini-4-neon'],
  },
  {
    vendor: 'openai',
    label: 'OpenAI · GPT',
    aliases: ['openai', 'gpt', 'chatgpt'],
    models: [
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
    ],
  },
  {
    vendor: 'xai',
    label: 'xAI · Grok',
    aliases: ['xai', 'grok'],
    models: [
      'grok-4.5',
      'grok-4.6',
      'grok-4.7',
      'grok-imagine-image',
      'grok-imagine-image-2.0',
      'grok-imagine-video',
      'grok-imagine-video-1.5',
    ],
  },
];

export function detectModelVendor(modelName: string): ModelVendorId | null {
  const q = modelName.trim().toLowerCase();
  if (!q) return null;
  if (q.startsWith('claude') || q.includes('anthropic')) return 'anthropic';
  if (q.startsWith('deepseek')) return 'deepseek';
  if (q.startsWith('gemini') || q.includes('google')) return 'google';
  if (q.startsWith('gpt') || q.startsWith('o1') || q.startsWith('o3') || q.startsWith('o4')) return 'openai';
  if (q.startsWith('grok') || q.includes('xai')) return 'xai';
  return null;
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

interface ModelComboboxProps {
  id?: string;
  value: string;
  onChange: (nextValue: string) => void;
  placeholder?: string;
}

function matchesSegmentPrefix(model: string, q: string): boolean {
  const lower = model.toLowerCase();
  if (lower.startsWith(q)) return true;
  return lower.split(/[-.]/).some((seg) => seg.startsWith(q));
}

export const ModelCombobox: React.FC<ModelComboboxProps> = ({
  id = 'cfg-grok-model',
  value,
  onChange,
  placeholder = '请选择或输入模型名称',
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const [open, setOpen] = useState(false);
  const [filterActive, setFilterActive] = useState(false);
  const [pos, setPos] = useState<DropdownPos | null>(null);

  const activeVendor = useMemo(() => detectModelVendor(value), [value]);

  const filteredGroups = useMemo(() => {
    const q = filterActive ? value.trim().toLowerCase() : '';
    if (!q) return MODEL_CATALOG_GROUPS;

    // First pass: crisp segment-prefix or vendor-prefix matches (e.g. "ge" -> gemini-*)
    const prefixGroups = MODEL_CATALOG_GROUPS.map((group) => {
      const vendorPrefix = group.aliases.some((alias) => alias.startsWith(q));
      const matched = group.models.filter((m) => matchesSegmentPrefix(m, q));
      return {
        ...group,
        models: matched.length > 0 ? matched : vendorPrefix ? group.models : [],
      };
    }).filter((g) => g.models.length > 0);

    if (prefixGroups.length > 0) return prefixGroups;

    // Fallback pass: general substring match (e.g. version numbers like "4.6" or "1017")
    const normalizedQ = q.replace(/\./g, '-');
    return MODEL_CATALOG_GROUPS.map((group) => {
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
    }).filter((g) => g.models.length > 0);
  }, [filterActive, value]);

  const updateDropdownPosition = useCallback(() => {
    const el = containerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const spaceBelow = Math.max(0, window.innerHeight - rect.bottom - 12);
    const spaceAbove = Math.max(0, rect.top - 12);
    const openUpward = spaceBelow < 220 && spaceAbove > spaceBelow;

    if (openUpward) {
      setPos({
        left: rect.left,
        width: rect.width,
        bottom: window.innerHeight - rect.top + 6,
        maxHeight: Math.min(280, Math.max(140, spaceAbove)),
      });
    } else {
      setPos({
        left: rect.left,
        width: rect.width,
        top: rect.bottom + 6,
        maxHeight: Math.min(280, Math.max(140, spaceBelow)),
      });
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    updateDropdownPosition();

    const onOutsideMouseDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (containerRef.current?.contains(target)) return;
      if (dropdownRef.current?.contains(target)) return;
      setOpen(false);
      setFilterActive(false);
    };

    const onViewportChange = (e: Event) => {
      if (e.type === 'scroll' && dropdownRef.current && dropdownRef.current.contains(e.target as Node)) {
        return;
      }
      updateDropdownPosition();
    };

    document.addEventListener('mousedown', onOutsideMouseDown);
    window.addEventListener('resize', onViewportChange);
    window.addEventListener('scroll', onViewportChange, true);
    return () => {
      document.removeEventListener('mousedown', onOutsideMouseDown);
      window.removeEventListener('resize', onViewportChange);
      window.removeEventListener('scroll', onViewportChange, true);
    };
  }, [open, updateDropdownPosition]);

  const handleSelectModel = (model: string) => {
    onChange(model);
    setOpen(false);
    setFilterActive(false);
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
            className="overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-2xl divide-y divide-slate-100 dark:divide-slate-800"
          >
            {filteredGroups.length > 0 ? (
              filteredGroups.map((group) => (
                <div key={group.vendor} className="py-1">
                  <div className="px-3 py-1.5 flex items-center justify-between text-[11px] font-semibold text-slate-500 dark:text-slate-400 bg-slate-50/95 dark:bg-slate-800/90 sticky top-0 z-10 backdrop-blur-xs">
                    <span className="inline-flex items-center gap-1.5">
                      <VendorIcon vendor={group.vendor} className="w-3.5 h-3.5" />
                      <span>{group.label}</span>
                    </span>
                    <span className="text-[10px] font-normal text-slate-400">{group.models.length} 个模型</span>
                  </div>
                  <div className="p-1 space-y-0.5">
                    {group.models.map((model) => {
                      const selected = value.trim().toLowerCase() === model.toLowerCase();
                      return (
                        <button
                          key={model}
                          type="button"
                          role="option"
                          aria-selected={selected}
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => handleSelectModel(model)}
                          className={`w-full px-2.5 py-1.5 rounded-lg text-left font-mono text-xs flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                            selected
                              ? 'bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-200 font-semibold'
                              : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                          }`}
                        >
                          <span className="inline-flex items-center gap-2 min-w-0">
                            <VendorIcon vendor={group.vendor} className="w-3.5 h-3.5 shrink-0" />
                            <span className="truncate">{model}</span>
                          </span>
                          {selected && <Check className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" />}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))
            ) : (
              <div className="p-3 text-xs text-slate-500 dark:text-slate-400 flex items-center justify-between gap-2">
                <span className="truncate">
                  将使用自定义模型名：<strong className="font-mono text-slate-700 dark:text-slate-200">{value.trim()}</strong>
                </span>
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => setFilterActive(false)}
                  className="px-2 py-1 rounded-md text-[11px] bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 shrink-0 cursor-pointer"
                >
                  看全部模型
                </button>
              </div>
            )}
          </div>,
          document.body,
        )
      : null;

  return (
    <div ref={containerRef} className="relative">
      <div className="relative flex items-center">
        <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 flex items-center">
          <VendorIcon vendor={activeVendor} className="w-4 h-4" />
        </span>
        <input
          ref={inputRef}
          id={id}
          type="text"
          value={value}
          autoComplete="off"
          role="combobox"
          aria-expanded={open}
          aria-autocomplete="list"
          onFocus={() => {
            setFilterActive(false);
            setOpen(true);
          }}
          onChange={(e) => {
            const next = e.target.value;
            onChange(next);
            setFilterActive(Boolean(next.trim()));
            setOpen(true);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              setOpen(false);
              setFilterActive(false);
            } else if (e.key === 'ArrowDown' && !open) {
              setFilterActive(false);
              setOpen(true);
            } else if (e.key === 'Enter' && open && filterActive) {
              const first = filteredGroups[0]?.models[0];
              if (first) {
                e.preventDefault();
                handleSelectModel(first);
              }
            }
          }}
          placeholder={placeholder}
          className="w-full pl-9 pr-14 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
        />

        <div className="absolute right-1.5 top-1/2 -translate-y-1/2 flex items-center gap-0.5">
          {value && (
            <button
              type="button"
              onClick={() => {
                onChange('');
                setFilterActive(false);
                setOpen(true);
                inputRef.current?.focus();
              }}
              className="p-1 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              title="清空并查看全部模型"
              aria-label="清空模型名称"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setFilterActive(false);
              setOpen((prev) => !prev);
              inputRef.current?.focus();
            }}
            className="p-1 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            title="展开厂商模型列表"
            aria-label="展开模型列表"
          >
            <ChevronDown className={`w-3.5 h-3.5 transition-transform ${open ? 'rotate-180' : ''}`} />
          </button>
        </div>
      </div>

      {dropdownMenu}
    </div>
  );
};

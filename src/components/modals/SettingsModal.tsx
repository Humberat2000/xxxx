import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Eye,
  EyeOff,
  Globe,
  KeyRound,
  Plus,
  RefreshCw,
  Server,
  ShieldAlert,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { consoleApi, formatApiError } from '../../api/client';
import type { AiApiGroup, AiApiGroupSavePayload, SettingsData } from '../../types/console';
import { DEFAULT_AI_MODELS, detectModelVendor, KeyModelBindingPicker, ModelCombobox, VendorIcon } from './ModelCombobox';

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
}

interface KeySlotDraft {
  id: string;
  name: string;
  api_key_input: string;
  has_api_key: boolean;
  api_key_masked: string;
  clear_api_key: boolean;
  show_key: boolean;
  bound_models: string[];
}

interface ApiGroupDraft {
  id: string;
  name: string;
  api_base: string;
  keys: KeySlotDraft[];
}

function createEmptyKeySlot(indexNum: number): KeySlotDraft {
  return {
    id: `key-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name: `Key ${indexNum}`,
    api_key_input: '',
    has_api_key: false,
    api_key_masked: '',
    clear_api_key: false,
    show_key: false,
    bound_models: [],
  };
}

function createEmptyApiGroup(indexNum: number): ApiGroupDraft {
  return {
    id: `group-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name: `API 组 ${indexNum}`,
    api_base: '',
    keys: [createEmptyKeySlot(1)],
  };
}

function getNextGroupIndex(groups: ApiGroupDraft[]): number {
  const used = new Set(groups.map((g) => g.name.trim().toLowerCase()));
  let n = groups.length + 1;
  while (used.has(`api 组 ${n}`)) n += 1;
  return n;
}

function getNextKeyIndex(slots: KeySlotDraft[]): number {
  const used = new Set(slots.map((s) => s.name.trim().toLowerCase()));
  let n = slots.length + 1;
  while (used.has(`key ${n}`)) n += 1;
  return n;
}

function mapGroupsToDrafts(groups: AiApiGroup[]): ApiGroupDraft[] {
  return groups.map((g, gIdx) => ({
    id: g.id || `group-${gIdx + 1}`,
    name: g.name || `API 组 ${gIdx + 1}`,
    api_base: g.api_base || '',
    keys:
      Array.isArray(g.keys) && g.keys.length > 0
        ? g.keys.map((k, kIdx) => ({
            id: k.id || `key-${gIdx + 1}-${kIdx + 1}`,
            name: k.name || `Key ${kIdx + 1}`,
            api_key_input: '',
            has_api_key: Boolean(k.has_api_key),
            api_key_masked: k.api_key_masked || '',
            clear_api_key: false,
            show_key: false,
            bound_models: Array.isArray(k.bound_models) ? k.bound_models : [],
          }))
        : [createEmptyKeySlot(1)],
  }));
}

function buildGroupsFromSettings(data: Partial<SettingsData>): ApiGroupDraft[] {
  if (Array.isArray(data.ai_api_groups) && data.ai_api_groups.length > 0) {
    return mapGroupsToDrafts(data.ai_api_groups);
  }
  if (Array.isArray(data.ai_api_keys) && data.ai_api_keys.length > 0) {
    const grouped: ApiGroupDraft[] = [];
    const baseToIndex = new Map<string, number>();
    data.ai_api_keys.forEach((k, idx) => {
      const base = (k.api_base || '').trim();
      const baseKey = base.toLowerCase();
      let gIdx = baseToIndex.get(baseKey);
      if (gIdx === undefined) {
        gIdx = grouped.length;
        baseToIndex.set(baseKey, gIdx);
        grouped.push({
          id: `group-${gIdx + 1}`,
          name: `API 组 ${gIdx + 1}`,
          api_base: base,
          keys: [],
        });
      }
      grouped[gIdx].keys.push({
        id: k.id || `key-${idx + 1}`,
        name: k.name || `Key ${grouped[gIdx].keys.length + 1}`,
        api_key_input: '',
        has_api_key: Boolean(k.has_api_key),
        api_key_masked: k.api_key_masked || '',
        clear_api_key: false,
        show_key: false,
        bound_models: Array.isArray(k.bound_models) ? k.bound_models : [],
      });
    });
    if (grouped.length > 0) return grouped;
  }
  return [
    {
      id: 'group-1',
      name: 'API 组 1',
      api_base: data.grok_api_base || '',
      keys: [
        {
          id: 'key-1',
          name: 'Key 1',
          api_key_input: '',
          has_api_key: Boolean(data.has_grok_api_key),
          api_key_masked: data.grok_api_key_masked || '',
          clear_api_key: false,
          show_key: false,
          bound_models: data.grok_model ? [data.grok_model] : [],
        },
      ],
    },
  ];
}

function collectBoundModels(groups: ApiGroupDraft[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const g of groups) {
    for (const k of g.keys) {
      for (const m of k.bound_models) {
        const cleaned = m.trim();
        if (!cleaned) continue;
        const low = cleaned.toLowerCase();
        if (seen.has(low)) continue;
        seen.add(low);
        out.push(cleaned);
      }
    }
  }
  return out;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({ open, onClose, onSaved }) => {
  const [authToken, setAuthToken] = useState('');
  const [proxy, setProxy] = useState('');
  const [proxyMode, setProxyMode] = useState<'auto' | 'manual'>('auto');
  const [showToken, setShowToken] = useState(false);

  const [aiModels, setAiModels] = useState<string[]>(DEFAULT_AI_MODELS);
  const [apiGroups, setApiGroups] = useState<ApiGroupDraft[]>([
    {
      id: 'group-1',
      name: 'API 组 1',
      api_base: '',
      keys: [
        {
          id: 'key-1',
          name: 'Key 1',
          api_key_input: '',
          has_api_key: false,
          api_key_masked: '',
          clear_api_key: false,
          show_key: false,
          bound_models: [],
        },
      ],
    },
  ]);
  const [expandedGroupIds, setExpandedGroupIds] = useState<Record<string, boolean>>({ 'group-1': true });
  const [expandedKeyIds, setExpandedKeyIds] = useState<Record<string, boolean>>({ 'key-1': true });

  const [grokModel, setGrokModel] = useState('');
  const [grokUseProxy, setGrokUseProxy] = useState(false);

  const [loading, setLoading] = useState(false);
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'info' | 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    if (!open) return;
    setFeedback(null);
    setLoading(true);
    consoleApi
      .getSettings()
      .then((data) => {
        setAuthToken(data.auth_token || '');
        setProxy(data.proxy || '');
        setProxyMode(data.proxy_mode === 'manual' ? 'manual' : 'auto');
        setGrokUseProxy(Boolean(data.grok_use_proxy));

        const serverModels = Array.isArray(data.ai_models) ? data.ai_models : DEFAULT_AI_MODELS;
        setAiModels(serverModels);

        const nextGroups = buildGroupsFromSettings(data);
        setApiGroups(nextGroups);

        const boundList = collectBoundModels(nextGroups);
        const serverModel = (data.grok_model || '').trim();
        const serverModelBound = serverModel && boundList.some((m) => m.toLowerCase() === serverModel.toLowerCase());
        const resolvedActiveModel = serverModelBound ? serverModel : boundList[0] || '';
        setGrokModel(resolvedActiveModel);

        // Expand active group/key (or first group/key) by default while keeping extra entries neatly collapsed
        let activeGroupId = nextGroups[0]?.id || 'group-1';
        let activeKeyId = nextGroups[0]?.keys[0]?.id || 'key-1';
        if (resolvedActiveModel) {
          const low = resolvedActiveModel.toLowerCase();
          for (const g of nextGroups) {
            const found = g.keys.find((k) => k.bound_models.some((m) => m.toLowerCase() === low));
            if (found) {
              activeGroupId = g.id;
              activeKeyId = found.id;
              break;
            }
          }
        }
        setExpandedGroupIds({ [activeGroupId]: true });
        setExpandedKeyIds({ [activeKeyId]: true });
      })
      .catch((err) => {
        setFeedback({ kind: 'error', text: formatApiError(err, '读取设置失败') });
      })
      .finally(() => setLoading(false));
  }, [open]);

  const allBoundModels = useMemo(() => collectBoundModels(apiGroups), [apiGroups]);

  const bindingByModel = useMemo(() => {
    const map: Record<string, { id: string; name: string; groupId: string; groupName: string; groupApiBase: string }> = {};
    for (const group of apiGroups) {
      const gLabel = group.name.trim() || '未命名组';
      for (const slot of group.keys) {
        const kLabel = slot.name.trim() || '未命名 Key';
        for (const m of slot.bound_models) {
          const lower = m.trim().toLowerCase();
          if (lower && !map[lower]) {
            map[lower] = {
              id: slot.id,
              name: kLabel,
              groupId: group.id,
              groupName: gLabel,
              groupApiBase: group.api_base.trim(),
            };
          }
        }
      }
    }
    return map;
  }, [apiGroups]);

  const activeBoundInfo = useMemo(() => {
    const lower = grokModel.trim().toLowerCase();
    if (!lower) return null;
    for (const group of apiGroups) {
      const key = group.keys.find((s) => s.bound_models.some((m) => m.trim().toLowerCase() === lower));
      if (key) {
        return { group, key };
      }
    }
    return null;
  }, [grokModel, apiGroups]);

  const totalKeysCount = useMemo(
    () => apiGroups.reduce((acc, g) => acc + g.keys.length, 0),
    [apiGroups],
  );

  if (!open) return null;

  const reconcileActiveModel = (nextGroups: ApiGroupDraft[], preferredIfEmpty = '') => {
    const bound = collectBoundModels(nextGroups);
    const currentLow = grokModel.trim().toLowerCase();
    if (currentLow && bound.some((m) => m.toLowerCase() === currentLow)) {
      return;
    }
    if (preferredIfEmpty && bound.some((m) => m.toLowerCase() === preferredIfEmpty.toLowerCase())) {
      setGrokModel(preferredIfEmpty);
      return;
    }
    setGrokModel(bound[0] || '');
  };

  const handleAddModel = (modelName: string) => {
    const cleaned = modelName.trim();
    if (!cleaned || /\s/.test(cleaned)) return;
    setAiModels((prev) => {
      if (prev.some((m) => m.toLowerCase() === cleaned.toLowerCase())) return prev;
      return [...prev, cleaned];
    });
  };

  const handleDeleteModel = (modelName: string) => {
    const lower = modelName.trim().toLowerCase();
    setAiModels((prev) => prev.filter((m) => m.toLowerCase() !== lower));
    setApiGroups((prev) => {
      const next = prev.map((g) => ({
        ...g,
        keys: g.keys.map((slot) => ({
          ...slot,
          bound_models: slot.bound_models.filter((m) => m.toLowerCase() !== lower),
        })),
      }));
      reconcileActiveModel(next);
      return next;
    });
  };

  const handleResetDefaultModels = () => {
    setAiModels((prev) => {
      const seen = new Set(prev.map((m) => m.toLowerCase()));
      const additions = DEFAULT_AI_MODELS.filter((m) => !seen.has(m.toLowerCase()));
      return additions.length > 0 ? [...prev, ...additions] : [...DEFAULT_AI_MODELS];
    });
  };

  const handleAddApiGroup = () => {
    const nextGroup = createEmptyApiGroup(getNextGroupIndex(apiGroups));
    setApiGroups((prev) => [...prev, nextGroup]);
    setExpandedGroupIds((prev) => ({ ...prev, [nextGroup.id]: true }));
    if (nextGroup.keys[0]) {
      setExpandedKeyIds((prev) => ({ ...prev, [nextGroup.keys[0].id]: true }));
    }
  };

  const handleDeleteApiGroup = (groupId: string) => {
    setApiGroups((prev) => {
      if (prev.length <= 1) return prev;
      const next = prev.filter((g) => g.id !== groupId);
      reconcileActiveModel(next);
      return next;
    });
  };

  const handleUpdateApiGroup = (groupId: string, updater: (prev: ApiGroupDraft) => ApiGroupDraft) => {
    setApiGroups((prev) => prev.map((g) => (g.id === groupId ? updater(g) : g)));
  };

  const handleAddKeyToGroup = (groupId: string) => {
    let createdKeyId = '';
    setApiGroups((prev) =>
      prev.map((g) => {
        if (g.id !== groupId) return g;
        const newKey = createEmptyKeySlot(getNextKeyIndex(g.keys));
        createdKeyId = newKey.id;
        return { ...g, keys: [...g.keys, newKey] };
      }),
    );
    setExpandedGroupIds((prev) => ({ ...prev, [groupId]: true }));
    if (createdKeyId) {
      setExpandedKeyIds((prev) => ({ ...prev, [createdKeyId]: true }));
    }
  };

  const handleDeleteKeyFromGroup = (groupId: string, keyId: string) => {
    setApiGroups((prev) => {
      const next = prev.map((g) => {
        if (g.id !== groupId || g.keys.length <= 1) return g;
        return { ...g, keys: g.keys.filter((k) => k.id !== keyId) };
      });
      reconcileActiveModel(next);
      return next;
    });
  };

  const handleUpdateKeyInGroup = (groupId: string, keyId: string, updater: (prev: KeySlotDraft) => KeySlotDraft) => {
    setApiGroups((prev) =>
      prev.map((g) => {
        if (g.id !== groupId) return g;
        return { ...g, keys: g.keys.map((k) => (k.id === keyId ? updater(k) : k)) };
      }),
    );
  };

  // Strict 1-to-N binding across ALL groups & keys:
  // Each model can belong to at most ONE Key; selecting it in another Key transfers it automatically.
  const handleToggleModelBinding = (targetKeyId: string, modelName: string) => {
    const cleaned = modelName.trim();
    if (!cleaned) return;
    const lower = cleaned.toLowerCase();

    setApiGroups((prev) => {
      let alreadyMine = false;
      for (const g of prev) {
        const target = g.keys.find((k) => k.id === targetKeyId);
        if (target) {
          alreadyMine = target.bound_models.some((m) => m.toLowerCase() === lower);
          break;
        }
      }

      const next = prev.map((g) => ({
        ...g,
        keys: g.keys.map((slot) => {
          const filtered = slot.bound_models.filter((m) => m.toLowerCase() !== lower);
          if (slot.id === targetKeyId && !alreadyMine) {
            return { ...slot, bound_models: [...filtered, cleaned] };
          }
          return { ...slot, bound_models: filtered };
        }),
      }));
      reconcileActiveModel(next, !alreadyMine ? cleaned : '');
      return next;
    });
  };

  const handleToggleVendorModels = (targetKeyId: string, vendorModels: string[]) => {
    if (vendorModels.length === 0) return;
    const vendorLowerSet = new Set(vendorModels.map((m) => m.toLowerCase()));

    setApiGroups((prev) => {
      let allMine = false;
      for (const g of prev) {
        const target = g.keys.find((k) => k.id === targetKeyId);
        if (target) {
          const targetLowerSet = new Set(target.bound_models.map((m) => m.toLowerCase()));
          allMine = vendorModels.every((m) => targetLowerSet.has(m.toLowerCase()));
          break;
        }
      }

      const next = prev.map((g) => ({
        ...g,
        keys: g.keys.map((slot) => {
          const remaining = slot.bound_models.filter((m) => !vendorLowerSet.has(m.toLowerCase()));
          if (slot.id === targetKeyId && !allMine) {
            return { ...slot, bound_models: [...remaining, ...vendorModels] };
          }
          return { ...slot, bound_models: remaining };
        }),
      }));
      reconcileActiveModel(next, !allMine ? vendorModels[0] : '');
      return next;
    });
  };

  const toggleGroupExpanded = (groupId: string) => {
    setExpandedGroupIds((prev) => ({ ...prev, [groupId]: !prev[groupId] }));
  };

  const toggleKeyExpanded = (keyId: string) => {
    setExpandedKeyIds((prev) => ({ ...prev, [keyId]: !prev[keyId] }));
  };

  const handleProbeProxy = async () => {
    setFeedback(null);
    try {
      const res = await consoleApi.probeSystemProxy(true);
      setProxyMode('auto');
      if (res.proxy) setProxy(res.proxy);
      setFeedback({
        kind: res.enabled ? 'success' : 'info',
        text: res.detail || (res.enabled ? `已自动跟随代理: ${res.proxy}` : '未检测到开启的系统代理'),
      });
    } catch (err) {
      setFeedback({ kind: 'error', text: formatApiError(err, '探测系统代理失败') });
    }
  };

  const handleTestProxy = async () => {
    setTesting(true);
    setFeedback(null);
    const activeApiBase =
      activeBoundInfo?.group.api_base.trim() || apiGroups.find((g) => g.api_base.trim())?.api_base.trim() || '';
    try {
      const res = await consoleApi.testProxy({
        proxy: proxy.trim(),
        auth_token: authToken.trim(),
        grok_api_base: activeApiBase,
        grok_use_proxy: grokUseProxy,
      });
      setFeedback({
        kind: res.ok ? 'success' : 'error',
        text: res.detail || res.summary || (res.ok ? '代理与连通性检测通过' : '检测未通过'),
      });
    } catch (err) {
      setFeedback({ kind: 'error', text: formatApiError(err, '测试连接失败') });
    } finally {
      setTesting(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFeedback(null);
    try {
      const groupsPayload: AiApiGroupSavePayload[] = apiGroups.map((group, gIdx) => ({
        id: group.id,
        name: group.name.trim() || `API 组 ${gIdx + 1}`,
        api_base: group.api_base.trim(),
        keys: group.keys.map((slot, kIdx) => ({
          id: slot.id,
          name: slot.name.trim() || `Key ${kIdx + 1}`,
          api_key: slot.api_key_input.trim() || undefined,
          clear_api_key: slot.clear_api_key && !slot.api_key_input.trim(),
          bound_models: slot.bound_models,
        })),
      }));
      const primaryGroup = activeBoundInfo?.group || apiGroups[0];

      const res = await consoleApi.saveSettings({
        auth_token: authToken.trim(),
        proxy: proxy.trim(),
        proxy_mode: proxyMode,
        grok_api_base: primaryGroup?.api_base.trim() || '',
        grok_model: grokModel.trim(),
        grok_use_proxy: grokUseProxy,
        ai_models: aiModels,
        ai_api_groups: groupsPayload,
      });

      if (Array.isArray(res.ai_models)) {
        setAiModels(res.ai_models);
      }
      if (Array.isArray(res.ai_api_groups) && res.ai_api_groups.length > 0) {
        setApiGroups(mapGroupsToDrafts(res.ai_api_groups));
      }
      setFeedback({ kind: 'success', text: '设置已保存到本地配置文件。' });
      onSaved();
      setTimeout(() => {
        onClose();
      }, 300);
    } catch (err) {
      setFeedback({ kind: 'error', text: formatApiError(err, '保存失败') });
    } finally {
      setSaving(false);
    }
  };

  const activeKeyReady = Boolean(
    activeBoundInfo &&
      ((activeBoundInfo.key.has_api_key && !activeBoundInfo.key.clear_api_key) ||
        activeBoundInfo.key.api_key_input.trim()),
  );
  const activeBaseReady = Boolean(activeBoundInfo?.group.api_base.trim());

  return (
    <div
      id="settings-modal"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between sticky top-0 bg-white dark:bg-slate-900 z-20">
          <div className="flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-indigo-500" />
            <h3 className="text-sm font-bold">X Token、代理与翻译 API 设置</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSave} className="p-5 space-y-4 text-xs">
          {loading ? (
            <div className="py-6 text-center text-slate-400">正在加载当前配置...</div>
          ) : (
            <>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="cfg-auth-token" className="block font-semibold text-slate-700 dark:text-slate-200 mb-1">
                    X (Twitter) Cookie: auth_token
                  </label>
                  <div className="relative">
                    <input
                      id="cfg-auth-token"
                      type={showToken ? 'text' : 'password'}
                      value={authToken}
                      onChange={(e) => setAuthToken(e.target.value)}
                      placeholder="填入 40 位左右的 auth_token，或使用浏览器扩展同步"
                      className="w-full pr-9 pl-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 font-mono text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
                    />
                    <button
                      type="button"
                      onClick={() => setShowToken((v) => !v)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                      title={showToken ? '隐藏' : '显示'}
                    >
                      {showToken ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                  <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                    仅保存在本机 user_settings.json，用于 X 搜索与受限推文。
                  </p>
                </div>

                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <label htmlFor="cfg-proxy" className="inline-flex items-center gap-1.5 font-semibold text-slate-700 dark:text-slate-200">
                      <Globe className="w-3.5 h-3.5 text-emerald-500" />
                      <span>网络代理地址</span>
                    </label>
                    <div className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => setProxyMode('auto')}
                        className={`px-2 py-0.5 rounded-md text-[10px] border cursor-pointer ${
                          proxyMode === 'auto'
                            ? 'bg-indigo-600 border-indigo-600 text-white'
                            : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        自动系统
                      </button>
                      <button
                        type="button"
                        onClick={() => setProxyMode('manual')}
                        className={`px-2 py-0.5 rounded-md text-[10px] border cursor-pointer ${
                          proxyMode === 'manual'
                            ? 'bg-indigo-600 border-indigo-600 text-white'
                            : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        手动
                      </button>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <input
                      id="cfg-proxy"
                      type="text"
                      value={proxy}
                      onChange={(e) => {
                        setProxy(e.target.value);
                        setProxyMode('manual');
                      }}
                      placeholder="http://127.0.0.1:7890"
                      className="flex-1 min-w-0 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 font-mono text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
                    />
                    <button
                      type="button"
                      onClick={handleProbeProxy}
                      className="inline-flex items-center gap-1 px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-medium cursor-pointer shrink-0"
                      title="探测并读取系统代理"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>探测</span>
                    </button>
                  </div>
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/30 p-3.5 space-y-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="inline-flex items-center gap-1.5 font-semibold text-slate-800 dark:text-slate-100">
                    <Sparkles className="w-3.5 h-3.5 text-amber-500" />
                    <span>词库补全翻译 API（按 Base URL 分组 · 多 Key 绑定）</span>
                  </div>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    已绑 {allBoundModels.length} 个模型 · {apiGroups.length} 个 API 组 · {totalKeysCount} 个 Key
                  </span>
                </div>

                {/* Active Model Selector (Bound-Models Only) */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label htmlFor="cfg-grok-model" className="block font-semibold text-slate-700 dark:text-slate-200">
                      当前调用模型
                    </label>
                    <span className="text-[11px] text-slate-400 dark:text-slate-500">
                      仅展示已绑定 Key 的模型 · 管理模型库请在下方点击「选择 / 绑定模型」
                    </span>
                  </div>
                  <ModelCombobox
                    id="cfg-grok-model"
                    value={grokModel}
                    onChange={setGrokModel}
                    boundModels={allBoundModels}
                    bindingByModel={bindingByModel}
                    placeholder={
                      allBoundModels.length > 0 ? '请选择已绑定 Key 的模型' : '请先在下方 API 组中为 Key 绑定模型'
                    }
                  />

                  {activeBoundInfo ? (
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md ${
                          activeKeyReady && activeBaseReady
                            ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                            : 'bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300'
                        }`}
                      >
                        <span>
                          路由：{activeBoundInfo.group.name || 'API 组'} · {activeBoundInfo.key.name || 'Key'}
                          {!activeBaseReady
                            ? '（该 API 组尚未填写 Base URL）'
                            : !activeKeyReady
                              ? '（该 Key 窗口尚未填写 API Key）'
                              : '（配置已就绪）'}
                        </span>
                      </span>
                    </div>
                  ) : (
                    allBoundModels.length === 0 && (
                      <div className="text-[11px] text-slate-400 dark:text-slate-500">
                        暂无可调用模型：请在下方任意 Key 窗口点击「选择 / 绑定模型」绑定至少一个模型。
                      </div>
                    )
                  )}
                </div>

                {/* API Endpoint Groups */}
                <div className="space-y-2.5 pt-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-700 dark:text-slate-200">
                      API 地址分组（同组共享 Base URL · 组与 Key 均可点击折叠）
                    </span>
                    <button
                      type="button"
                      onClick={handleAddApiGroup}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-900 dark:bg-indigo-600 hover:bg-slate-800 dark:hover:bg-indigo-500 text-white text-[11px] font-medium cursor-pointer shrink-0"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>添加 API 组</span>
                    </button>
                  </div>

                  <div className="space-y-2.5">
                    {apiGroups.map((group, gIdx) => {
                      const isGroupExpanded = Boolean(expandedGroupIds[group.id]);
                      const canDeleteGroup = apiGroups.length > 1;
                      const groupBoundCount = group.keys.reduce((acc, k) => acc + k.bound_models.length, 0);

                      return (
                        <div
                          key={group.id}
                          className="rounded-xl border border-slate-200 dark:border-slate-700/80 bg-white dark:bg-slate-900/90 overflow-hidden"
                        >
                          {/* Collapsible API Group Header */}
                          <div
                            role="button"
                            tabIndex={0}
                            onClick={() => toggleGroupExpanded(group.id)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                toggleGroupExpanded(group.id);
                              }
                            }}
                            className="px-3 py-2.5 flex items-center justify-between gap-2 bg-slate-50/70 dark:bg-slate-800/40 hover:bg-slate-100/70 dark:hover:bg-slate-800/70 transition-colors cursor-pointer select-none"
                          >
                            <div className="flex items-center gap-1.5 min-w-0 flex-1">
                              {isGroupExpanded ? (
                                <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
                              ) : (
                                <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                              )}
                              <Server className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
                              <input
                                type="text"
                                value={group.name}
                                maxLength={30}
                                onClick={(e) => e.stopPropagation()}
                                onChange={(e) =>
                                  handleUpdateApiGroup(group.id, (prev) => ({ ...prev, name: e.target.value }))
                                }
                                placeholder={`API 组 ${gIdx + 1}`}
                                aria-label={`API 组 ${gIdx + 1} 名称`}
                                className="w-28 sm:w-36 px-1.5 py-0.5 rounded-md border border-transparent hover:border-slate-200 dark:hover:border-slate-700 focus:border-indigo-400 bg-transparent font-semibold text-xs text-slate-800 dark:text-slate-100 focus:outline-none cursor-text"
                              />
                              <span className="hidden sm:inline-block font-mono text-[11px] text-slate-400 dark:text-slate-500 truncate max-w-[180px]">
                                {group.api_base.trim() || '未填 Base URL'}
                              </span>
                              <span className="px-1.5 py-0.5 rounded bg-slate-200/70 dark:bg-slate-700/70 text-slate-600 dark:text-slate-300 text-[10px] shrink-0">
                                {group.keys.length} Key · {groupBoundCount} 模型
                              </span>
                            </div>

                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleAddKeyToGroup(group.id);
                                }}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-[11px] font-medium cursor-pointer"
                                title="向此 API 组添加新 Key"
                              >
                                <Plus className="w-3 h-3" />
                                <span>添加 Key</span>
                              </button>
                              <button
                                type="button"
                                disabled={!canDeleteGroup}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleDeleteApiGroup(group.id);
                                }}
                                title={canDeleteGroup ? '删除此 API 组' : '至少保留 1 个 API 组'}
                                aria-label={`删除 ${group.name || `API 组 ${gIdx + 1}`}`}
                                className={`p-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 ${
                                  canDeleteGroup
                                    ? 'text-slate-500 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer'
                                    : 'text-slate-300 dark:text-slate-600 opacity-50 cursor-not-allowed'
                                }`}
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>

                          {/* Expanded API Group Body */}
                          {isGroupExpanded && (
                            <div className="p-3 space-y-2.5 border-t border-slate-100 dark:border-slate-800">
                              <div>
                                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                                  共享 API 地址（Base URL）
                                </label>
                                <input
                                  type="text"
                                  value={group.api_base}
                                  onChange={(e) =>
                                    handleUpdateApiGroup(group.id, (prev) => ({ ...prev, api_base: e.target.value }))
                                  }
                                  placeholder="例如 https://api.example.com/v1"
                                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/60 font-mono text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
                                />
                              </div>

                              {/* Keys inside this Group */}
                              <div className="space-y-2">
                                {group.keys.map((slot, kIdx) => {
                                  const isKeyExpanded = Boolean(expandedKeyIds[slot.id]);
                                  const canDeleteKey = group.keys.length > 1;
                                  const keyStatusLabel = slot.clear_api_key
                                    ? '待清除'
                                    : slot.api_key_input.trim()
                                      ? '已输入待保存'
                                      : slot.has_api_key
                                        ? `已存 ${slot.api_key_masked}`
                                        : '未填 Key';

                                  return (
                                    <div
                                      key={slot.id}
                                      className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/30 overflow-hidden"
                                    >
                                      {/* Collapsible Key Header */}
                                      <div
                                        role="button"
                                        tabIndex={0}
                                        onClick={() => toggleKeyExpanded(slot.id)}
                                        onKeyDown={(e) => {
                                          if (e.key === 'Enter' || e.key === ' ') {
                                            e.preventDefault();
                                            toggleKeyExpanded(slot.id);
                                          }
                                        }}
                                        className="px-2.5 py-2 flex flex-wrap items-center justify-between gap-2 hover:bg-slate-100/70 dark:hover:bg-slate-800/60 transition-colors cursor-pointer select-none"
                                      >
                                        <div className="flex items-center gap-1.5 min-w-0 flex-1">
                                          {isKeyExpanded ? (
                                            <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                                          ) : (
                                            <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                                          )}
                                          <KeyRound className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
                                          <input
                                            type="text"
                                            value={slot.name}
                                            maxLength={30}
                                            onClick={(e) => e.stopPropagation()}
                                            onChange={(e) =>
                                              handleUpdateKeyInGroup(group.id, slot.id, (prev) => ({
                                                ...prev,
                                                name: e.target.value,
                                              }))
                                            }
                                            placeholder={`Key ${kIdx + 1}`}
                                            aria-label={`${group.name} Key ${kIdx + 1} 名称`}
                                            className="w-24 sm:w-32 px-1.5 py-0.5 rounded-md border border-transparent hover:border-slate-200 dark:hover:border-slate-700 focus:border-indigo-400 bg-transparent font-semibold text-xs text-slate-800 dark:text-slate-100 focus:outline-none cursor-text"
                                          />
                                          <span
                                            className={`text-[11px] font-mono truncate ${
                                              slot.clear_api_key
                                                ? 'text-rose-600 dark:text-rose-400'
                                                : slot.has_api_key || slot.api_key_input.trim()
                                                  ? 'text-emerald-700 dark:text-emerald-300'
                                                  : 'text-slate-400 dark:text-slate-500'
                                            }`}
                                          >
                                            {keyStatusLabel}
                                          </span>
                                          <span className="px-1.5 py-0.5 rounded bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 text-[10px] shrink-0">
                                            已绑 {slot.bound_models.length}
                                          </span>
                                        </div>

                                        <div className="flex items-center gap-1.5 shrink-0">
                                          <KeyModelBindingPicker
                                            keyId={slot.id}
                                            keyName={slot.name || `Key ${kIdx + 1}`}
                                            groupName={group.name || `API 组 ${gIdx + 1}`}
                                            models={aiModels}
                                            boundModels={slot.bound_models}
                                            bindingByModel={bindingByModel}
                                            onToggleModel={(modelName) => handleToggleModelBinding(slot.id, modelName)}
                                            onToggleVendorModels={(vendorModels) =>
                                              handleToggleVendorModels(slot.id, vendorModels)
                                            }
                                            onAddModel={handleAddModel}
                                            onDeleteModel={handleDeleteModel}
                                            onResetDefaultModels={handleResetDefaultModels}
                                          />
                                          <button
                                            type="button"
                                            disabled={!canDeleteKey}
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              handleDeleteKeyFromGroup(group.id, slot.id);
                                            }}
                                            title={canDeleteKey ? '删除此 Key 窗口' : '每个 API 组至少保留 1 个 Key'}
                                            aria-label={`删除 ${slot.name || `Key ${kIdx + 1}`}`}
                                            className={`p-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 ${
                                              canDeleteKey
                                                ? 'text-slate-500 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer'
                                                : 'text-slate-300 dark:text-slate-600 opacity-50 cursor-not-allowed'
                                            }`}
                                          >
                                            <Trash2 className="w-3 h-3" />
                                          </button>
                                        </div>
                                      </div>

                                      {/* Expanded Key Body */}
                                      {isKeyExpanded && (
                                        <div className="px-3 pb-3 pt-2 border-t border-slate-200/70 dark:border-slate-800 bg-white dark:bg-slate-900/70 space-y-2.5">
                                          <div>
                                            <div className="flex items-center justify-between gap-2 mb-1">
                                              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300">
                                                API Key
                                              </label>
                                              {slot.has_api_key && !slot.clear_api_key && (
                                                <button
                                                  type="button"
                                                  onClick={() =>
                                                    handleUpdateKeyInGroup(group.id, slot.id, (prev) => ({
                                                      ...prev,
                                                      clear_api_key: true,
                                                      api_key_input: '',
                                                    }))
                                                  }
                                                  className="text-[11px] text-rose-600 dark:text-rose-400 hover:underline cursor-pointer"
                                                >
                                                  清除 Key
                                                </button>
                                              )}
                                            </div>
                                            <div className="relative">
                                              <input
                                                type={slot.show_key ? 'text' : 'password'}
                                                value={slot.api_key_input}
                                                onChange={(e) => {
                                                  const val = e.target.value;
                                                  handleUpdateKeyInGroup(group.id, slot.id, (prev) => ({
                                                    ...prev,
                                                    api_key_input: val,
                                                    clear_api_key: val.trim() ? false : prev.clear_api_key,
                                                  }));
                                                }}
                                                placeholder={
                                                  slot.clear_api_key
                                                    ? '已标记清除，可重新输入新 Key'
                                                    : slot.has_api_key
                                                      ? `已保存 (${slot.api_key_masked})，留空不变`
                                                      : '请输入 API Key'
                                                }
                                                className="w-full pr-8 pl-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/60 font-mono text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
                                              />
                                              <button
                                                type="button"
                                                onClick={() =>
                                                  handleUpdateKeyInGroup(group.id, slot.id, (prev) => ({
                                                    ...prev,
                                                    show_key: !prev.show_key,
                                                  }))
                                                }
                                                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                                                title={slot.show_key ? '隐藏' : '显示'}
                                              >
                                                {slot.show_key ? (
                                                  <EyeOff className="w-3.5 h-3.5" />
                                                ) : (
                                                  <Eye className="w-3.5 h-3.5" />
                                                )}
                                              </button>
                                            </div>
                                          </div>

                                          {slot.bound_models.length > 0 ? (
                                            <div className="flex flex-wrap gap-1.5">
                                              {slot.bound_models.map((m) => (
                                                <span
                                                  key={m}
                                                  className="inline-flex items-center gap-1 pl-2 pr-1 py-0.5 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono text-[11px] text-slate-700 dark:text-slate-200"
                                                >
                                                  <VendorIcon vendor={detectModelVendor(m)} className="w-3 h-3 shrink-0" />
                                                  <span>{m}</span>
                                                  <button
                                                    type="button"
                                                    onClick={() => handleToggleModelBinding(slot.id, m)}
                                                    title={`解除绑定 ${m}`}
                                                    aria-label={`解除绑定 ${m}`}
                                                    className="p-0.5 rounded text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 cursor-pointer"
                                                  >
                                                    <X className="w-3 h-3" />
                                                  </button>
                                                </span>
                                              ))}
                                            </div>
                                          ) : (
                                            <div className="text-[11px] text-slate-400 dark:text-slate-500">
                                              暂未绑定模型，点击上方「选择 / 绑定模型」可勾选多个模型（也支持增删模型库）。
                                            </div>
                                          )}
                                        </div>
                                      )}
                                    </div>
                                  );
                                })}
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <label className="inline-flex items-center gap-2 py-1.5 px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 cursor-pointer select-none">
                    <input
                      id="cfg-grok-use-proxy"
                      type="checkbox"
                      checked={grokUseProxy}
                      onChange={(e) => setGrokUseProxy(e.target.checked)}
                      className="rounded border-slate-300 dark:border-slate-600 text-indigo-600 focus:ring-indigo-500"
                    />
                    <span className="text-xs font-medium text-slate-700 dark:text-slate-200">API 请求走代理</span>
                  </label>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    优先直连，失败再试代理；未配置 Key 仅拦截新增翻译，不影响词库检索。
                  </span>
                </div>
              </div>

              {feedback && (
                <div
                  className={`rounded-xl px-3 py-2.5 flex items-start gap-2 border ${
                    feedback.kind === 'success'
                      ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
                      : feedback.kind === 'error'
                        ? 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200'
                        : 'bg-sky-50 dark:bg-sky-950/40 border-sky-200 dark:border-sky-800 text-sky-800 dark:text-sky-200'
                  }`}
                >
                  {feedback.kind === 'error' ? (
                    <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                  ) : (
                    <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                  )}
                  <span className="break-all">{feedback.text}</span>
                </div>
              )}

              <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                <button
                  id="btn-test-proxy"
                  type="button"
                  disabled={testing}
                  onClick={handleTestProxy}
                  className="px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 font-medium cursor-pointer disabled:opacity-50"
                >
                  {testing ? '检测中...' : '测试代理与连通性'}
                </button>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={onClose}
                    className="px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 font-medium cursor-pointer"
                  >
                    取消
                  </button>
                  <button
                    id="btn-save-settings"
                    type="submit"
                    disabled={saving}
                    className="px-4 py-2 rounded-xl bg-slate-900 dark:bg-indigo-600 hover:bg-slate-800 dark:hover:bg-indigo-500 text-white font-semibold cursor-pointer disabled:opacity-50"
                  >
                    {saving ? '保存中...' : '保存设置'}
                  </button>
                </div>
              </div>
            </>
          )}
        </form>
      </div>
    </div>
  );
};

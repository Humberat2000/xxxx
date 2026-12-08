import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Download,
  Eye,
  EyeOff,
  Globe,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  countCustomizedExtraModelParams,
  DEFAULT_AI_MODEL_PARAMS,
  getModelParamProfile,
  isRemovedMediaModel,
  normalizeAiModelParams,
  type AiModelParams,
} from '../../../ai_model_params';
import { consoleApi, formatApiError } from '../../api/client';
import type { AiApiGroup, AiApiGroupSavePayload, SettingsData } from '../../types/console';
import { ModelParamsEditorFields } from '../ModelParamsControl';
import { DEFAULT_AI_MODELS, detectModelVendor, KeyModelBindingPicker, ModelCombobox, VendorIcon } from './ModelCombobox';

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
  onBackupImported?: () => void;
}

type SettingsTab = 'general' | 'models' | 'prompt' | 'backup';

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
            bound_models: Array.isArray(k.bound_models)
              ? k.bound_models.filter((m) => !isRemovedMediaModel(m))
              : [],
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
        bound_models: Array.isArray(k.bound_models)
          ? k.bound_models.filter((m) => !isRemovedMediaModel(m))
          : [],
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
          bound_models: data.grok_model && !isRemovedMediaModel(data.grok_model) ? [data.grok_model] : [],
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

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  onClose,
  onSaved,
  onBackupImported,
}) => {
  const [activeTab, setActiveTab] = useState<SettingsTab>('general');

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
  const [aiVisionModel, setAiVisionModel] = useState('');
  const [grokUseProxy, setGrokUseProxy] = useState(false);
  const [modelParams, setModelParams] = useState<AiModelParams>(DEFAULT_AI_MODEL_PARAMS);
  const [showExtraModelParams, setShowExtraModelParams] = useState(false);
  const [grokSystemPrompt, setGrokSystemPrompt] = useState('');
  const [defaultSystemPrompt, setDefaultSystemPrompt] = useState('');

  const [backupIncludeSecrets, setBackupIncludeSecrets] = useState(false);
  const [exportingBackup, setExportingBackup] = useState(false);
  const [importingBackup, setImportingBackup] = useState(false);
  const [importMode, setImportMode] = useState<'merge' | 'overwrite'>('merge');
  const [importSettingsFlag, setImportSettingsFlag] = useState(true);
  const [importLexiconFlag, setImportLexiconFlag] = useState(true);
  const [importDraft, setImportDraft] = useState<{
    fileName: string;
    bundle: Record<string, unknown>;
    exportedAt: string;
    includeSecrets: boolean;
    groupsCount: number;
    modelsCount: number;
    builtinCategoriesCount: number;
    builtinEntriesCount: number;
    customLexiconCount: number;
  } | null>(null);
  const backupFileInputRef = useRef<HTMLInputElement>(null);

  const [loading, setLoading] = useState(false);
  const [syncingToken, setSyncingToken] = useState(false);
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'info' | 'success' | 'error'; text: string } | null>(null);

  const loadSettingsIntoForm = useCallback(() => {
    setLoading(true);
    return consoleApi
      .getSettings()
      .then((data) => {
        setAuthToken(data.auth_token || '');
        setProxy(data.proxy || '');
        setProxyMode(data.proxy_mode === 'manual' ? 'manual' : 'auto');
        setGrokUseProxy(Boolean(data.grok_use_proxy));
        const loadedParams = normalizeAiModelParams(data, DEFAULT_AI_MODEL_PARAMS, false);
        setModelParams(loadedParams);
        const fallbackPrompt = data.default_grok_system_prompt || data.grok_system_prompt || '';
        setDefaultSystemPrompt(fallbackPrompt);
        setGrokSystemPrompt(data.grok_system_prompt || fallbackPrompt);

        const rawServerModels = Array.isArray(data.ai_models) ? data.ai_models : DEFAULT_AI_MODELS;
        const serverModels = rawServerModels.filter((m) => !isRemovedMediaModel(m));
        setAiModels(serverModels);

        const nextGroups = buildGroupsFromSettings(data);
        setApiGroups(nextGroups);

        const boundList = collectBoundModels(nextGroups);
        const serverModel = (data.grok_model || '').trim();
        const serverModelBound =
          serverModel &&
          !isRemovedMediaModel(serverModel) &&
          boundList.some((m) => m.toLowerCase() === serverModel.toLowerCase());
        const resolvedActiveModel = serverModelBound ? serverModel : boundList[0] || '';
        setGrokModel(resolvedActiveModel);
        const serverVisionModel = (data.ai_vision_model || '').trim();
        setAiVisionModel(
          serverVisionModel && !isRemovedMediaModel(serverVisionModel) ? serverVisionModel : '',
        );
        setShowExtraModelParams(countCustomizedExtraModelParams(loadedParams, resolvedActiveModel) > 0);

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
  }, []);

  const syncTokenFromExtension = useCallback((silent = false) => {
    const requestId = `sync_tok_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    if (!silent) {
      setSyncingToken(true);
      setFeedback(null);
    }

    return new Promise<boolean>((resolve) => {
      let settled = false;
      let timerId = 0;

      const finish = (ok: boolean) => {
        if (settled) return;
        settled = true;
        window.removeEventListener('message', onMsg);
        if (timerId) window.clearTimeout(timerId);
        if (!silent) setSyncingToken(false);
        resolve(ok);
      };

      const onMsg = async (event: MessageEvent) => {
        const data = event.data;
        if (
          !data ||
          data.source !== 'x_split_bridge' ||
          data.type !== 'SYNC_TOKEN_RESULT' ||
          data.requestId !== requestId
        ) {
          return;
        }
        if (typeof data.auth_token === 'string' && data.auth_token.trim()) {
          const nextTok = data.auth_token.trim();
          let changed = false;
          try {
            const pushRes = await consoleApi.pushExtensionToken(nextTok);
            changed = Boolean(pushRes.changed);
          } catch {
            // ignore
          }
          setAuthToken((prev) => {
            if (prev.trim() !== nextTok) changed = true;
            return nextTok;
          });
          if (!silent || changed) {
            setFeedback({
              kind: 'success',
              text: changed ? '已从 Chrome X 页面同步最新 auth_token。' : '当前 auth_token 已是 X 页面最新账号凭证。',
            });
          }
          finish(true);
          return;
        }
        if (!silent) {
          setFeedback({
            kind: data.synced ? 'success' : 'info',
            text: data.detail || data.error || '未能读取 X 登录凭证，请先在右侧 X 页面完成登录。',
          });
        }
        finish(false);
      };

      window.addEventListener('message', onMsg);
      timerId = window.setTimeout(() => {
        if (!silent) {
          setFeedback({
            kind: 'info',
            text: '未检测到 Chrome 扩展响应（可刷新控制台或先打开扩展，或直接手动粘贴 auth_token）。',
          });
        }
        finish(false);
      }, 1800);

      window.postMessage({ source: 'x_console_page', type: 'SYNC_TOKEN', requestId }, '*');
    });
  }, []);

  useEffect(() => {
    if (!open) return;
    setFeedback(null);
    setImportDraft(null);
    void loadSettingsIntoForm().then(() => {
      void syncTokenFromExtension(true);
    });
  }, [open, loadSettingsIntoForm, syncTokenFromExtension]);

  useEffect(() => {
    if (!open) return;
    const onTokenSynced = (ev: Event) => {
      const detail = (ev as CustomEvent<{ auth_token?: string; changed?: boolean }>).detail;
      const nextTok = String(detail?.auth_token || '').trim();
      if (!nextTok) return;
      setAuthToken((prev) => {
        if (prev.trim() !== nextTok) {
          setFeedback({
            kind: 'success',
            text: '检测到 X 账号切换，已自动同步最新 auth_token。',
          });
        }
        return nextTok;
      });
    };
    window.addEventListener('gdl:auth-token-synced', onTokenSynced);
    return () => {
      window.removeEventListener('gdl:auth-token-synced', onTokenSynced);
    };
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

  const visionBoundInfo = useMemo(() => {
    const target = (aiVisionModel.trim() || grokModel.trim()).toLowerCase();
    if (!target) return null;
    for (const group of apiGroups) {
      const key = group.keys.find((s) => s.bound_models.some((m) => m.trim().toLowerCase() === target));
      if (key) {
        return { group, key };
      }
    }
    return null;
  }, [aiVisionModel, grokModel, apiGroups]);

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
    if (aiVisionModel.trim().toLowerCase() === lower) {
      setAiVisionModel('');
    }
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
      const isOk = Boolean(res.ok) && res.token_valid !== false;
      setFeedback({
        kind: isOk ? 'success' : 'error',
        text: res.detail || res.summary || (isOk ? '代理与连通性检测通过' : '检测未通过'),
      });
    } catch (err) {
      setFeedback({ kind: 'error', text: formatApiError(err, '测试连接失败') });
    } finally {
      setTesting(false);
    }
  };

  const handleExportBackup = async () => {
    setExportingBackup(true);
    setFeedback(null);
    try {
      const bundle = await consoleApi.exportBackup(backupIncludeSecrets);
      const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
      const fileName = `gdl-console-backup-${stamp}.json`;
      const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = fileName;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
      setFeedback({
        kind: 'success',
        text: `已导出配置与词库备份 (${fileName})${backupIncludeSecrets ? '，包含敏感凭据，请妥善保管' : '（已脱敏）'}`,
      });
    } catch (err) {
      setFeedback({ kind: 'error', text: formatApiError(err, '导出备份失败') });
    } finally {
      setExportingBackup(false);
    }
  };

  const handleSelectBackupFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setFeedback(null);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as unknown;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        setFeedback({ kind: 'error', text: '所选文件不是有效的 JSON 对象备份。' });
        return;
      }
      const obj = parsed as Record<string, unknown>;
      const settingsObj =
        obj.settings && typeof obj.settings === 'object' && !Array.isArray(obj.settings)
          ? (obj.settings as Record<string, unknown>)
          : null;
      const builtinObj =
        obj.builtin_lexicon && typeof obj.builtin_lexicon === 'object' && !Array.isArray(obj.builtin_lexicon)
          ? (obj.builtin_lexicon as Record<string, unknown>)
          : null;
      const customArr = Array.isArray(obj.custom_lexicon) ? obj.custom_lexicon : [];

      if (!settingsObj && !builtinObj && customArr.length === 0) {
        setFeedback({ kind: 'error', text: '备份文件中未检测到 settings、builtin_lexicon 或 custom_lexicon 字段。' });
        return;
      }

      const groupsCount = Array.isArray(settingsObj?.ai_api_groups) ? settingsObj.ai_api_groups.length : 0;
      const modelsCount = Array.isArray(settingsObj?.ai_models) ? settingsObj.ai_models.length : 0;
      const builtinCategoriesCount = Array.isArray(builtinObj?.categories) ? builtinObj.categories.length : 0;
      const builtinEntriesCount = Array.isArray(builtinObj?.entries) ? builtinObj.entries.length : 0;

      setImportDraft({
        fileName: file.name,
        bundle: obj,
        exportedAt: typeof obj.exported_at === 'string' ? obj.exported_at : '未知时间',
        includeSecrets: Boolean(obj.include_secrets),
        groupsCount,
        modelsCount,
        builtinCategoriesCount,
        builtinEntriesCount,
        customLexiconCount: customArr.length,
      });
    } catch {
      setFeedback({ kind: 'error', text: '读取或解析备份 JSON 失败，请检查文件是否完整。' });
    }
  };

  const handleConfirmImportBackup = async () => {
    if (!importDraft || importingBackup) return;
    if (!importSettingsFlag && !importLexiconFlag) {
      setFeedback({ kind: 'error', text: '请至少勾选一项要恢复的数据（设置或词库）。' });
      return;
    }
    setImportingBackup(true);
    setFeedback(null);
    try {
      const res = await consoleApi.importBackup({
        bundle: importDraft.bundle,
        mode: importMode,
        import_settings: importSettingsFlag,
        import_lexicon: importLexiconFlag,
      });
      const imp = res.imported;
      const summaryParts: string[] = [];
      if (imp.settings) {
        summaryParts.push(`设置 (${imp.settings.groups_count ?? 0} 个 API 组)`);
      }
      if (imp.builtin_lexicon) {
        summaryParts.push(`内置词库 ${imp.builtin_lexicon.entriesCount ?? 0} 词`);
      }
      if (imp.custom_lexicon) {
        const customCnt = imp.custom_lexicon.importedCount ?? imp.custom_lexicon.imported ?? 0;
        summaryParts.push(`自定义词条 ${customCnt} 条`);
      }
      await loadSettingsIntoForm();
      onBackupImported?.();
      setImportDraft(null);
      setFeedback({
        kind: 'success',
        text: `备份导入完成（${importMode === 'overwrite' ? '覆盖模式' : '合并模式'}）：${summaryParts.join(' · ') || '已更新'}`,
      });
    } catch (err) {
      setFeedback({ kind: 'error', text: formatApiError(err, '导入备份失败') });
    } finally {
      setImportingBackup(false);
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
        ai_vision_model: aiVisionModel.trim(),
        grok_use_proxy: grokUseProxy,
        ...modelParams,
        grok_system_prompt: grokSystemPrompt.trim(),
        ai_models: aiModels,
        ai_api_groups: groupsPayload,
      });

      setModelParams(normalizeAiModelParams(res, modelParams, false));

      if (typeof res.default_grok_system_prompt === 'string') {
        setDefaultSystemPrompt(res.default_grok_system_prompt);
      }
      if (typeof res.grok_system_prompt === 'string') {
        setGrokSystemPrompt(res.grok_system_prompt);
      }
      if (Array.isArray(res.ai_models)) {
        setAiModels(res.ai_models);
      }
      if (Array.isArray(res.ai_api_groups) && res.ai_api_groups.length > 0) {
        setApiGroups(mapGroupsToDrafts(res.ai_api_groups));
      }
      setFeedback({ kind: 'success', text: '设置已保存。' });
      onSaved();
      setTimeout(() => {
        onClose();
      }, 280);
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
  const visionKeyReady = Boolean(
    visionBoundInfo &&
      ((visionBoundInfo.key.has_api_key && !visionBoundInfo.key.clear_api_key) ||
        visionBoundInfo.key.api_key_input.trim()),
  );
  const visionBaseReady = Boolean(visionBoundInfo?.group.api_base.trim());
  const isPromptCustomized = Boolean(
    defaultSystemPrompt && grokSystemPrompt.trim() !== defaultSystemPrompt.trim(),
  );

  return (
    <div
      id="settings-modal"
      className="ui-modal-backdrop fixed inset-0 z-50 flex items-center justify-center p-4 bg-stone-950/50 backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="ui-pop w-full max-w-3xl h-[min(680px,88vh)] flex flex-col rounded-2xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-[#1C1B19] shadow-2xl overflow-hidden">
        {/* Clean Header + Underline Tab Bar */}
        <div className="px-6 pt-5 border-b border-stone-200/80 dark:border-stone-800 shrink-0">
          <div className="flex items-center justify-between gap-4 pb-4">
            <h3 className="text-base font-semibold tracking-tight text-stone-900 dark:text-stone-100">
              Token 与代理设置
            </h3>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-stone-400 hover:text-stone-800 dark:hover:text-stone-100 hover:bg-stone-100 dark:hover:bg-stone-800 transition-colors cursor-pointer"
              aria-label="关闭设置"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <nav className="flex items-center gap-6 overflow-x-auto" aria-label="设置分类">
            {(
              [
                { id: 'general', label: '通用与代理' },
                { id: 'models', label: '模型与 API 密钥' },
                { id: 'prompt', label: '翻译提示词' },
                { id: 'backup', label: '备份与迁移' },
              ] as Array<{ id: SettingsTab; label: string }>
            ).map((tab) => {
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`pb-3 text-[13px] font-medium border-b-2 transition-colors whitespace-nowrap cursor-pointer ${
                    active
                      ? 'border-[#C96442] dark:border-[#D97757] text-[#C96442] dark:text-[#D97757]'
                      : 'border-transparent text-stone-500 dark:text-stone-400 hover:text-stone-800 dark:hover:text-stone-200'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </nav>
        </div>

        <form onSubmit={handleSave} className="flex-1 min-h-0 flex flex-col">
          <div className="ui-scroll flex-1 overflow-y-auto px-6 py-6">
            {loading ? (
              <div className="py-16 text-center text-sm text-stone-400">正在加载设置...</div>
            ) : activeTab === 'general' ? (
              <div className="space-y-6">
                <div>
                  <div className="flex items-center justify-between gap-2 mb-2">
                    <label
                      htmlFor="cfg-auth-token"
                      className="text-[13px] font-medium text-stone-800 dark:text-stone-200"
                    >
                      X Cookie: auth_token
                    </label>
                    <button
                      id="btn-sync-x-auth-token"
                      type="button"
                      disabled={syncingToken}
                      onClick={() => void syncTokenFromExtension(false)}
                      title="从当前 Chrome 中已登录的 X 页面立即同步最新 auth_token"
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium text-[#C96442] dark:text-[#D97757] hover:bg-[#C96442]/10 dark:hover:bg-[#D97757]/15 disabled:opacity-50 transition-colors cursor-pointer"
                    >
                      <RefreshCw className={`w-3 h-3 ${syncingToken ? 'animate-spin' : ''}`} />
                      <span>{syncingToken ? '同步中...' : '从 X 同步'}</span>
                    </button>
                  </div>
                  <div className="relative">
                    <input
                      id="cfg-auth-token"
                      type={showToken ? 'text' : 'password'}
                      value={authToken}
                      onChange={(e) => setAuthToken(e.target.value)}
                      placeholder="填入 auth_token"
                      className="w-full h-10 pr-10 pl-3.5 rounded-lg border border-stone-200 dark:border-stone-700 bg-white dark:bg-[#161513] font-mono text-[13px] text-stone-900 dark:text-stone-100 placeholder:text-stone-400 focus:outline-none focus:border-[#C96442] dark:focus:border-[#D97757] focus:ring-2 focus:ring-[#C96442]/15"
                    />
                    <button
                      type="button"
                      onClick={() => setShowToken((v) => !v)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-stone-400 hover:text-stone-700 dark:hover:text-stone-200 cursor-pointer"
                      title={showToken ? '隐藏' : '显示'}
                    >
                      {showToken ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <div className="border-t border-stone-100 dark:border-stone-800 pt-6 space-y-3">
                  <div className="flex items-center justify-between gap-3">
                    <label
                      htmlFor="cfg-proxy"
                      className="text-[13px] font-medium text-stone-800 dark:text-stone-200"
                    >
                      网络代理地址
                    </label>

                    <div className="inline-flex items-center p-0.5 rounded-lg bg-stone-100 dark:bg-stone-800 border border-stone-200/80 dark:border-stone-700">
                      <button
                        type="button"
                        onClick={() => setProxyMode('auto')}
                        className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                          proxyMode === 'auto'
                            ? 'bg-white dark:bg-[#1C1B19] text-[#C96442] dark:text-[#D97757] shadow-xs'
                            : 'text-stone-500 dark:text-stone-400 hover:text-stone-800'
                        }`}
                      >
                        自动系统
                      </button>
                      <button
                        type="button"
                        onClick={() => setProxyMode('manual')}
                        className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                          proxyMode === 'manual'
                            ? 'bg-white dark:bg-[#1C1B19] text-[#C96442] dark:text-[#D97757] shadow-xs'
                            : 'text-stone-500 dark:text-stone-400 hover:text-stone-800'
                        }`}
                      >
                        手动
                      </button>
                    </div>
                  </div>

                  <div className="flex items-center gap-2.5">
                    <input
                      id="cfg-proxy"
                      type="text"
                      value={proxy}
                      onChange={(e) => {
                        setProxy(e.target.value);
                        setProxyMode('manual');
                      }}
                      placeholder="http://127.0.0.1:7890"
                      className="flex-1 min-w-0 h-10 px-3.5 rounded-lg border border-stone-200 dark:border-stone-700 bg-white dark:bg-[#161513] font-mono text-[13px] text-stone-900 dark:text-stone-100 placeholder:text-stone-400 focus:outline-none focus:border-[#C96442] dark:focus:border-[#D97757] focus:ring-2 focus:ring-[#C96442]/15"
                    />
                    <button
                      type="button"
                      onClick={handleProbeProxy}
                      className="inline-flex items-center gap-1.5 h-10 px-4 rounded-lg border border-stone-200 dark:border-stone-700 bg-white dark:bg-[#1C1B19] hover:bg-stone-50 dark:hover:bg-stone-800 text-xs font-medium text-stone-700 dark:text-stone-200 cursor-pointer shrink-0 transition-colors"
                    >
                      <RefreshCw className="w-3.5 h-3.5 text-stone-500" />
                      <span>探测系统代理</span>
                    </button>
                  </div>
                </div>
              </div>
            ) : activeTab === 'models' ? (
              <div className="space-y-6">
                {/* Active Model Section (Flat, zero nested cards) */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="cfg-grok-model"
                      className="text-[13px] font-medium text-stone-800 dark:text-stone-200"
                    >
                      当前调用模型
                    </label>
                    {activeBoundInfo && (
                      <span
                        className={`text-xs ${
                          activeKeyReady && activeBaseReady
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-[#C96442] dark:text-[#D97757]'
                        }`}
                      >
                        {activeBoundInfo.group.name || 'API 组'} · {activeBoundInfo.key.name || 'Key'}
                        {!activeBaseReady ? ' · 未填 Base URL' : !activeKeyReady ? ' · 未填 Key' : ''}
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-2.5">
                    <div className="flex-1 min-w-0">
                      <ModelCombobox
                        id="cfg-grok-model"
                        value={grokModel}
                        onChange={setGrokModel}
                        boundModels={allBoundModels}
                        bindingByModel={bindingByModel}
                        placeholder={allBoundModels.length > 0 ? '请选择模型' : '请先在下方绑定模型'}
                      />
                    </div>

                    <button
                      id="cfg-grok-use-proxy"
                      type="button"
                      aria-pressed={grokUseProxy}
                      onClick={() => setGrokUseProxy((v) => !v)}
                      title={
                        grokUseProxy
                          ? '已开启：API 请求将通过网络代理发送（点击切换为直连）'
                          : '已关闭：API 请求将直连发送（点击开启走代理）'
                      }
                      className={`inline-flex items-center gap-2 h-10 px-3.5 rounded-lg border text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                        grokUseProxy
                          ? 'border-[#C96442] dark:border-[#D97757] bg-[#C96442]/10 dark:bg-[#D97757]/15 text-[#B55535] dark:text-[#F0A88D]'
                          : 'border-stone-200 dark:border-stone-700 bg-white dark:bg-[#161513] text-stone-600 dark:text-stone-300 hover:border-stone-300 dark:hover:border-stone-600 hover:bg-stone-50 dark:hover:bg-stone-800/60'
                      }`}
                    >
                      <Globe
                        className={`w-3.5 h-3.5 shrink-0 ${
                          grokUseProxy ? 'text-[#C96442] dark:text-[#D97757]' : 'text-stone-400 dark:text-stone-500'
                        }`}
                      />
                      <span>API 请求走代理</span>
                      <span
                        className={`w-1.5 h-1.5 rounded-full shrink-0 transition-colors ${
                          grokUseProxy
                            ? 'bg-[#C96442] dark:bg-[#D97757]'
                            : 'bg-stone-300 dark:bg-stone-600'
                        }`}
                        aria-hidden="true"
                      />
                    </button>
                  </div>

                  {/* Dedicated AI Vision Model Selector (Optional) */}
                  <div className="pt-3 space-y-2 border-t border-stone-100 dark:border-stone-800/80">
                    <div className="flex items-center justify-between gap-2">
                      <label
                        htmlFor="cfg-ai-vision-model"
                        className="text-[13px] font-medium text-stone-800 dark:text-stone-200"
                      >
                        识图专用模型
                        <span className="ml-1.5 text-xs font-normal text-stone-500 dark:text-stone-400">
                          （可选 · 留空默认复用主模型 {grokModel ? `「${grokModel}」` : ''}）
                        </span>
                      </label>
                      {aiVisionModel.trim() ? (
                        visionBoundInfo ? (
                          <span
                            className={`text-xs ${
                              visionKeyReady && visionBaseReady
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : 'text-[#C96442] dark:text-[#D97757]'
                            }`}
                          >
                            {visionBoundInfo.group.name || 'API 组'} · {visionBoundInfo.key.name || 'Key'}
                            {!visionBaseReady ? ' · 未填 Base URL' : !visionKeyReady ? ' · 未填 Key' : ''}
                          </span>
                        ) : (
                          <span className="text-xs text-amber-600 dark:text-amber-400">
                            未单独绑定 · 将尝试复用主模型所在 API 组
                          </span>
                        )
                      ) : null}
                    </div>

                    <div className="flex items-center gap-2.5">
                      <div className="flex-1 min-w-0">
                        <ModelCombobox
                          id="cfg-ai-vision-model"
                          value={aiVisionModel}
                          onChange={setAiVisionModel}
                          boundModels={allBoundModels}
                          bindingByModel={bindingByModel}
                          placeholder={
                            grokModel
                              ? `留空复用主模型（${grokModel}）`
                              : '留空复用主模型（可先绑定支持视觉的模型）'
                          }
                        />
                      </div>

                      {aiVisionModel.trim() && (
                        <button
                          id="btn-clear-ai-vision-model"
                          type="button"
                          onClick={() => setAiVisionModel('')}
                          className="inline-flex items-center gap-1 h-10 px-3 rounded-lg border border-stone-200 dark:border-stone-700 bg-white dark:bg-[#161513] text-xs font-medium text-stone-600 dark:text-stone-300 hover:bg-stone-50 dark:hover:bg-stone-800/60 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>复用主模型</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {(() => {
                    const activeProfile = getModelParamProfile(
                      grokModel,
                      modelParams.grok_reasoning_effort,
                      modelParams.grok_response_format,
                    );
                    const customizedExtraCount = countCustomizedExtraModelParams(modelParams, grokModel);
                    const visibleExtraKeys = [
                      activeProfile.reasoningEffort.visible ? 'reasoning_effort' : null,
                      activeProfile.temperature.visible ? 'temperature' : null,
                      activeProfile.topP.visible ? 'top_p' : null,
                      activeProfile.presencePenalty.visible ? 'presence_penalty' : null,
                      activeProfile.frequencyPenalty.visible ? 'frequency_penalty' : null,
                      activeProfile.maxTokens.visible ? activeProfile.maxTokens.field : null,
                      activeProfile.seed.visible ? 'seed' : null,
                      activeProfile.responseFormat.visible ? 'response_format' : null,
                    ].filter(Boolean);

                    return (
                      <div className="pt-2">
                        <div className="flex items-center justify-between gap-3">
                          <button
                            id="cfg-toggle-extra-model-params"
                            type="button"
                            aria-expanded={showExtraModelParams}
                            title={`当前模型可调参数：${visibleExtraKeys.join(' / ')}`}
                            onClick={() => setShowExtraModelParams((v) => !v)}
                            className="inline-flex items-center gap-1.5 min-w-0 text-xs font-medium text-stone-700 dark:text-stone-300 hover:text-[#C96442] dark:hover:text-[#D97757] cursor-pointer text-left"
                          >
                            {showExtraModelParams ? (
                              <ChevronDown className="w-3.5 h-3.5 shrink-0" />
                            ) : (
                              <ChevronRight className="w-3.5 h-3.5 shrink-0" />
                            )}
                            <span className="truncate">
                              模型参数调节（{activeProfile.familyLabel} · 当前可调 {visibleExtraKeys.length} 项）
                            </span>
                              {customizedExtraCount > 0 && (
                                <span className="px-1.5 py-0.5 rounded bg-[#C96442]/12 dark:bg-[#D97757]/18 text-[11px] font-mono text-[#C96442] dark:text-[#D97757] shrink-0">
                                  已调 {customizedExtraCount} 项
                                </span>
                              )}
                            </button>

                            {showExtraModelParams && (
                              <button
                                id="cfg-reset-model-params"
                                type="button"
                                onClick={() => setModelParams({ ...DEFAULT_AI_MODEL_PARAMS })}
                                className="inline-flex items-center gap-1 text-xs text-stone-500 hover:text-[#C96442] dark:hover:text-[#D97757] cursor-pointer shrink-0 whitespace-nowrap"
                              >
                                <RotateCcw className="w-3 h-3" />
                                <span>恢复全部默认</span>
                              </button>
                            )}
                          </div>

                          {showExtraModelParams && (
                            <div className="mt-3 rounded-xl border border-stone-200/80 dark:border-stone-800 bg-white dark:bg-[#181715] p-3.5">
                              <ModelParamsEditorFields
                                idPrefix="cfg"
                                model={grokModel}
                                value={modelParams}
                                onChange={(patch) =>
                                  setModelParams((prev) =>
                                    normalizeAiModelParams({ ...prev, ...patch }, prev, false),
                                  )
                                }
                              />
                          </div>
                        )}
                      </div>
                    );
                  })()}
                </div>

                {/* API Endpoint Groups */}
                <div className="border-t border-stone-100 dark:border-stone-800 pt-6 space-y-4">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-baseline gap-3 min-w-0">
                      <span className="text-[13px] font-semibold text-stone-900 dark:text-stone-100">
                        API 地址分组
                      </span>
                      <span className="text-xs text-stone-500 dark:text-stone-400 tabular-nums">
                        {apiGroups.length} 组 · {totalKeysCount} Key · {allBoundModels.length} 模型
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={handleAddApiGroup}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#C96442] hover:bg-[#B55535] dark:bg-[#D97757] dark:hover:bg-[#E08466] text-white text-xs font-medium cursor-pointer shrink-0 transition-colors"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>添加 API 组</span>
                    </button>
                  </div>

                  <div className="space-y-3">
                    {apiGroups.map((group, gIdx) => {
                      const isGroupExpanded = Boolean(expandedGroupIds[group.id]);
                      const canDeleteGroup = apiGroups.length > 1;
                      const groupBoundCount = group.keys.reduce((acc, k) => acc + k.bound_models.length, 0);

                      return (
                        <div
                          key={group.id}
                          className="rounded-xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-[#1C1B19] overflow-hidden"
                        >
                          {/* Group Header Row */}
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
                            className="px-4 py-3 flex items-center justify-between gap-3 bg-stone-50/70 dark:bg-stone-900/50 hover:bg-stone-100/70 dark:hover:bg-stone-800/60 transition-colors cursor-pointer select-none"
                          >
                            <div className="flex items-center gap-2 min-w-0 flex-1">
                              {isGroupExpanded ? (
                                <ChevronDown className="w-4 h-4 text-stone-400 shrink-0" />
                              ) : (
                                <ChevronRight className="w-4 h-4 text-stone-400 shrink-0" />
                              )}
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
                                className="w-28 sm:w-32 px-1.5 py-0.5 rounded border border-transparent hover:border-stone-300 dark:hover:border-stone-700 focus:border-[#C96442] dark:focus:border-[#D97757] bg-transparent font-semibold text-[13px] text-stone-900 dark:text-stone-100 focus:outline-none cursor-text"
                              />
                              <span className="hidden sm:inline font-mono text-xs text-stone-400 dark:text-stone-500 truncate max-w-[200px]">
                                {group.api_base.trim() || '未填 Base URL'}
                              </span>
                              <span className="text-xs text-stone-400 dark:text-stone-500 tabular-nums shrink-0">
                                · {group.keys.length} Key · {groupBoundCount} 模型
                              </span>
                            </div>

                            <div className="flex items-center gap-2 shrink-0">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleAddKeyToGroup(group.id);
                                }}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-stone-200 dark:border-stone-700 bg-white dark:bg-[#1C1B19] hover:border-[#C96442]/50 hover:text-[#C96442] dark:hover:text-[#D97757] text-stone-700 dark:text-stone-200 text-xs font-medium cursor-pointer transition-colors"
                              >
                                <Plus className="w-3.5 h-3.5 text-[#C96442] dark:text-[#D97757]" />
                                <span>添加 Key</span>
                              </button>
                              <button
                                type="button"
                                disabled={!canDeleteGroup}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleDeleteApiGroup(group.id);
                                }}
                                aria-label={`删除 ${group.name || `API 组 ${gIdx + 1}`}`}
                                className={`p-1.5 rounded-md ${
                                  canDeleteGroup
                                    ? 'text-stone-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer'
                                    : 'text-stone-300 dark:text-stone-700 opacity-50 cursor-not-allowed'
                                }`}
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>

                          {/* Group Body: Base URL + Flat Hairline-Divided Key List (NO nested Key boxes!) */}
                          {isGroupExpanded && (
                            <div className="border-t border-stone-100 dark:border-stone-800">
                              <div className="px-4 py-3.5 border-b border-stone-100 dark:border-stone-800">
                                <label className="block text-xs font-medium text-stone-600 dark:text-stone-300 mb-1.5">
                                  Base URL
                                </label>
                                <input
                                  type="text"
                                  value={group.api_base}
                                  onChange={(e) =>
                                    handleUpdateApiGroup(group.id, (prev) => ({ ...prev, api_base: e.target.value }))
                                  }
                                  placeholder="https://api.example.com/v1"
                                  className="w-full h-9 px-3 rounded-lg border border-stone-200 dark:border-stone-700 bg-white dark:bg-[#161513] font-mono text-xs text-stone-900 dark:text-stone-100 placeholder:text-stone-400 focus:outline-none focus:border-[#C96442] dark:focus:border-[#D97757]"
                                />
                              </div>

                              <div className="divide-y divide-stone-100 dark:divide-stone-800/80">
                                {group.keys.map((slot, kIdx) => {
                                  const isKeyExpanded = Boolean(expandedKeyIds[slot.id]);
                                  const canDeleteKey = group.keys.length > 1;
                                  const keyStatusLabel = slot.clear_api_key
                                    ? '待清除'
                                    : slot.api_key_input.trim()
                                      ? '已输入'
                                      : slot.has_api_key
                                        ? slot.api_key_masked
                                        : '未填 Key';

                                  return (
                                    <div key={slot.id}>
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
                                        className="px-4 py-2.5 flex items-center justify-between gap-3 hover:bg-stone-50/70 dark:hover:bg-stone-800/35 transition-colors cursor-pointer select-none"
                                      >
                                        <div className="flex items-center gap-2 min-w-0 flex-1">
                                          {isKeyExpanded ? (
                                            <ChevronDown className="w-3.5 h-3.5 text-stone-400 shrink-0" />
                                          ) : (
                                            <ChevronRight className="w-3.5 h-3.5 text-stone-400 shrink-0" />
                                          )}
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
                                            className="w-24 sm:w-28 px-1.5 py-0.5 rounded border border-transparent hover:border-stone-300 dark:hover:border-stone-700 focus:border-[#C96442] dark:focus:border-[#D97757] bg-transparent font-medium text-[13px] text-stone-900 dark:text-stone-100 focus:outline-none cursor-text"
                                          />
                                          <span
                                            className={`text-xs font-mono tabular-nums truncate ${
                                              slot.clear_api_key
                                                ? 'text-rose-600 dark:text-rose-400'
                                                : slot.has_api_key || slot.api_key_input.trim()
                                                  ? 'text-emerald-700 dark:text-emerald-400'
                                                  : 'text-stone-400 dark:text-stone-500'
                                            }`}
                                          >
                                            {keyStatusLabel}
                                          </span>
                                          <span className="text-xs text-stone-400 dark:text-stone-500 tabular-nums shrink-0">
                                            · 已绑 {slot.bound_models.length}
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
                                            aria-label={`删除 ${slot.name || `Key ${kIdx + 1}`}`}
                                            className={`p-1.5 rounded-md ${
                                              canDeleteKey
                                                ? 'text-stone-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer'
                                                : 'text-stone-300 dark:text-stone-700 opacity-50 cursor-not-allowed'
                                            }`}
                                          >
                                            <Trash2 className="w-3.5 h-3.5" />
                                          </button>
                                        </div>
                                      </div>

                                      {isKeyExpanded && (
                                        <div className="pl-10 pr-4 pb-3.5 pt-1.5 space-y-2.5 bg-stone-50/50 dark:bg-stone-950/30">
                                          <div>
                                            <div className="flex items-center justify-between gap-2 mb-1">
                                              <label className="text-xs font-medium text-stone-600 dark:text-stone-300">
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
                                                  className="text-xs text-rose-600 dark:text-rose-400 hover:underline cursor-pointer"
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
                                                    ? '已标记清除，可重新输入'
                                                    : slot.has_api_key
                                                      ? `已保存 (${slot.api_key_masked})，留空不变`
                                                      : '请输入 API Key'
                                                }
                                                className="w-full h-9 pr-9 pl-3 rounded-lg border border-stone-200 dark:border-stone-700 bg-white dark:bg-[#161513] font-mono text-xs text-stone-900 dark:text-stone-100 placeholder:text-stone-400 focus:outline-none focus:border-[#C96442] dark:focus:border-[#D97757]"
                                              />
                                              <button
                                                type="button"
                                                onClick={() =>
                                                  handleUpdateKeyInGroup(group.id, slot.id, (prev) => ({
                                                    ...prev,
                                                    show_key: !prev.show_key,
                                                  }))
                                                }
                                                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-stone-400 hover:text-stone-700 dark:hover:text-stone-200 cursor-pointer"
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

                                          {slot.bound_models.length > 0 && (
                                            <div className="flex flex-wrap gap-1.5 pt-0.5">
                                              {slot.bound_models.map((m) => (
                                                <span
                                                  key={m}
                                                  className="inline-flex items-center gap-1.5 pl-2 pr-1 py-0.5 rounded-md border border-stone-200 dark:border-stone-700 bg-white dark:bg-[#1C1B19] font-mono text-xs text-stone-700 dark:text-stone-200"
                                                >
                                                  <VendorIcon vendor={detectModelVendor(m)} className="w-3.5 h-3.5 shrink-0" />
                                                  <span>{m}</span>
                                                  <button
                                                    type="button"
                                                    onClick={() => handleToggleModelBinding(slot.id, m)}
                                                    aria-label={`解除绑定 ${m}`}
                                                    className="p-0.5 rounded text-stone-400 hover:text-rose-600 dark:hover:text-rose-400 cursor-pointer"
                                                  >
                                                    <X className="w-3 h-3" />
                                                  </button>
                                                </span>
                                              ))}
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
              </div>
            ) : activeTab === 'prompt' ? (
              /* Prompt Tab: Full spacious editor without cramped box */
              <div className="h-full flex flex-col gap-3">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <label
                      htmlFor="cfg-grok-system-prompt"
                      className="text-[13px] font-medium text-stone-800 dark:text-stone-200"
                    >
                      翻译系统提示词
                    </label>
                    {isPromptCustomized && (
                      <span className="text-xs text-[#C96442] dark:text-[#D97757]">· 已自定义</span>
                    )}
                  </div>

                  {defaultSystemPrompt && (
                    <button
                      type="button"
                      onClick={() => setGrokSystemPrompt(defaultSystemPrompt)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-stone-200 dark:border-stone-700 bg-white dark:bg-[#1C1B19] hover:bg-stone-50 dark:hover:bg-stone-800 text-xs font-medium text-stone-700 dark:text-stone-200 cursor-pointer shrink-0 transition-colors"
                    >
                      <RotateCcw className="w-3.5 h-3.5 text-stone-500" />
                      <span>恢复默认</span>
                    </button>
                  )}
                </div>

                <textarea
                  id="cfg-grok-system-prompt"
                  value={grokSystemPrompt}
                  onChange={(e) => setGrokSystemPrompt(e.target.value)}
                  placeholder="输入翻译系统提示词"
                  className="ui-scroll flex-1 min-h-[340px] w-full p-3.5 rounded-xl border border-stone-200 dark:border-stone-700 bg-stone-50/50 dark:bg-[#161513] font-mono text-xs leading-relaxed text-stone-900 dark:text-stone-100 focus:outline-none focus:border-[#C96442] dark:focus:border-[#D97757] focus:ring-2 focus:ring-[#C96442]/15 resize-none"
                />
              </div>
            ) : (
              /* Backup & Migration Tab */
              <div className="space-y-6">
                <div className="rounded-xl border border-stone-200 dark:border-stone-800 bg-stone-50/60 dark:bg-[#161513]/70 p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h4 className="text-[13px] font-semibold text-stone-900 dark:text-stone-100">
                        导出配置与词库备份
                      </h4>
                      <p className="text-xs text-stone-500 dark:text-stone-400 mt-0.5">
                        打包当前代理/模型设置、内置四语词库分组与词条、以及自定义翻译记忆，用于换机迁移或版本备份。
                      </p>
                    </div>
                    <button
                      id="btn-export-backup"
                      type="button"
                      disabled={exportingBackup}
                      onClick={handleExportBackup}
                      className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg bg-[#C96442] hover:bg-[#B55535] dark:bg-[#D97757] dark:hover:bg-[#E08466] text-white text-xs font-medium cursor-pointer disabled:opacity-50 shrink-0 transition-colors"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>{exportingBackup ? '正在导出...' : '导出 JSON 备份'}</span>
                    </button>
                  </div>

                  <label className="inline-flex items-center gap-2 cursor-pointer select-none text-xs text-stone-700 dark:text-stone-300">
                    <input
                      type="checkbox"
                      checked={backupIncludeSecrets}
                      onChange={(e) => setBackupIncludeSecrets(e.target.checked)}
                      className="rounded border-stone-300 dark:border-stone-600 accent-[#C96442] dark:accent-[#D97757]"
                    />
                    <span>包含 X auth_token 与各模型 API Key（明文凭据，仅用于可信设备迁移）</span>
                  </label>
                </div>

                <div className="rounded-xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-[#1C1B19] p-4 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h4 className="text-[13px] font-semibold text-stone-900 dark:text-stone-100">
                        从备份文件恢复
                      </h4>
                      <p className="text-xs text-stone-500 dark:text-stone-400 mt-0.5">
                        导入脱敏备份时将自动保留本机已保存的 auth_token 与 API Key，不会被空值覆盖。
                      </p>
                    </div>
                    <input
                      ref={backupFileInputRef}
                      type="file"
                      accept=".json,application/json"
                      onChange={handleSelectBackupFile}
                      className="hidden"
                    />
                    <button
                      type="button"
                      onClick={() => backupFileInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg border border-stone-200 dark:border-stone-700 bg-white dark:bg-[#1C1B19] hover:bg-stone-50 dark:hover:bg-stone-800 text-xs font-medium text-stone-700 dark:text-stone-200 cursor-pointer shrink-0 transition-colors"
                    >
                      <Upload className="w-3.5 h-3.5 text-[#C96442] dark:text-[#D97757]" />
                      <span>选择备份文件 (.json)</span>
                    </button>
                  </div>

                  {importDraft && (
                    <div className="rounded-lg border border-stone-200 dark:border-stone-800 bg-stone-50/70 dark:bg-[#161513] p-3.5 space-y-3 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-mono font-medium text-stone-800 dark:text-stone-200 truncate">
                          {importDraft.fileName}
                        </span>
                        <span className="text-stone-500 dark:text-stone-400">
                          导出时间: {importDraft.exportedAt} ·{' '}
                          {importDraft.includeSecrets ? '含敏感凭据' : '已脱敏'}
                        </span>
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono text-[11px] text-stone-600 dark:text-stone-300">
                        <div className="px-2.5 py-1.5 rounded bg-white dark:bg-[#1C1B19] border border-stone-200/80 dark:border-stone-800">
                          API 分组：{importDraft.groupsCount}
                        </div>
                        <div className="px-2.5 py-1.5 rounded bg-white dark:bg-[#1C1B19] border border-stone-200/80 dark:border-stone-800">
                          模型列表：{importDraft.modelsCount}
                        </div>
                        <div className="px-2.5 py-1.5 rounded bg-white dark:bg-[#1C1B19] border border-stone-200/80 dark:border-stone-800">
                          内置词库：{importDraft.builtinEntriesCount} 词 / {importDraft.builtinCategoriesCount} 类
                        </div>
                        <div className="px-2.5 py-1.5 rounded bg-white dark:bg-[#1C1B19] border border-stone-200/80 dark:border-stone-800">
                          自定义记忆：{importDraft.customLexiconCount} 条
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                        <div className="flex flex-wrap items-center gap-4">
                          <div className="inline-flex items-center p-0.5 rounded-md bg-stone-200/70 dark:bg-stone-800 border border-stone-200 dark:border-stone-700">
                            <button
                              type="button"
                              onClick={() => setImportMode('merge')}
                              className={`px-2.5 py-1 rounded text-xs font-medium cursor-pointer transition-colors ${
                                importMode === 'merge'
                                  ? 'bg-white dark:bg-[#1C1B19] text-[#C96442] dark:text-[#D97757] shadow-xs'
                                  : 'text-stone-500 dark:text-stone-400'
                              }`}
                            >
                              增量合并
                            </button>
                            <button
                              type="button"
                              onClick={() => setImportMode('overwrite')}
                              className={`px-2.5 py-1 rounded text-xs font-medium cursor-pointer transition-colors ${
                                importMode === 'overwrite'
                                  ? 'bg-white dark:bg-[#1C1B19] text-rose-600 dark:text-rose-400 shadow-xs'
                                  : 'text-stone-500 dark:text-stone-400'
                              }`}
                            >
                              完全覆盖词库
                            </button>
                          </div>

                          <label className="inline-flex items-center gap-1.5 cursor-pointer select-none text-stone-700 dark:text-stone-300">
                            <input
                              type="checkbox"
                              checked={importSettingsFlag}
                              onChange={(e) => setImportSettingsFlag(e.target.checked)}
                              className="rounded border-stone-300 dark:border-stone-600 accent-[#C96442]"
                            />
                            <span>恢复设置与密钥</span>
                          </label>

                          <label className="inline-flex items-center gap-1.5 cursor-pointer select-none text-stone-700 dark:text-stone-300">
                            <input
                              type="checkbox"
                              checked={importLexiconFlag}
                              onChange={(e) => setImportLexiconFlag(e.target.checked)}
                              className="rounded border-stone-300 dark:border-stone-600 accent-[#C96442]"
                            />
                            <span>恢复词库数据</span>
                          </label>
                        </div>

                        <button
                          id="btn-confirm-import-backup"
                          type="button"
                          disabled={importingBackup || (!importSettingsFlag && !importLexiconFlag)}
                          onClick={handleConfirmImportBackup}
                          className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-lg bg-[#C96442] hover:bg-[#B55535] dark:bg-[#D97757] dark:hover:bg-[#E08466] text-white text-xs font-semibold cursor-pointer disabled:opacity-50 transition-colors"
                        >
                          {importingBackup ? '导入中...' : '确认导入备份'}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Feedback + Clean Sticky Footer */}
          {feedback && (
            <div
              className={`mx-6 mb-3 rounded-lg px-3.5 py-2.5 flex items-center gap-2 text-xs border shrink-0 ${
                feedback.kind === 'success'
                  ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
                  : feedback.kind === 'error'
                    ? 'bg-rose-50 dark:bg-rose-950/30 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200'
                    : 'bg-stone-50 dark:bg-stone-800 border-stone-200 dark:border-stone-700 text-stone-700 dark:text-stone-200'
              }`}
            >
              {feedback.kind === 'error' ? (
                <ShieldAlert className="w-4 h-4 shrink-0" />
              ) : (
                <CheckCircle2 className="w-4 h-4 shrink-0" />
              )}
              <span className="break-all">{feedback.text}</span>
            </div>
          )}

          <div className="px-6 py-4 border-t border-stone-200/80 dark:border-stone-800 bg-stone-50/50 dark:bg-[#1C1B19] flex items-center justify-between gap-3 shrink-0">
            <button
              id="btn-test-proxy"
              type="button"
              disabled={testing}
              onClick={handleTestProxy}
              className="px-4 py-2 rounded-lg border border-stone-200 dark:border-stone-700 bg-white dark:bg-[#1C1B19] hover:bg-stone-50 dark:hover:bg-stone-800 text-xs font-medium text-stone-700 dark:text-stone-200 cursor-pointer disabled:opacity-50 transition-colors"
            >
              {testing ? '检测中...' : '测试代理与连通性'}
            </button>

            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-lg border border-stone-200 dark:border-stone-700 bg-white dark:bg-[#1C1B19] hover:bg-stone-50 dark:hover:bg-stone-800 text-xs font-medium text-stone-700 dark:text-stone-200 cursor-pointer transition-colors"
              >
                {activeTab === 'backup' ? '关闭' : '取消'}
              </button>
              {activeTab !== 'backup' && (
                <button
                  id="btn-save-settings"
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2 rounded-lg bg-[#C96442] hover:bg-[#B55535] dark:bg-[#D97757] dark:hover:bg-[#E08466] text-white text-xs font-semibold cursor-pointer disabled:opacity-50 transition-colors"
                >
                  {saving ? '保存中...' : '保存设置'}
                </button>
              )}
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};

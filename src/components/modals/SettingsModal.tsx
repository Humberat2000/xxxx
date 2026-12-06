import React, { useEffect, useState } from 'react';
import { CheckCircle2, Eye, EyeOff, Globe, KeyRound, RefreshCw, ShieldAlert, Sparkles, X } from 'lucide-react';
import { consoleApi, formatApiError } from '../../api/client';

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
}

const DEFAULT_GROK_API_BASE = 'https://fuelapi.top/v1';
const DEFAULT_GROK_MODEL = 'grok-4.5';

export const SettingsModal: React.FC<SettingsModalProps> = ({ open, onClose, onSaved }) => {
  const [authToken, setAuthToken] = useState('');
  const [proxy, setProxy] = useState('');
  const [proxyMode, setProxyMode] = useState<'auto' | 'manual'>('auto');
  const [showToken, setShowToken] = useState(false);

  const [grokApiBase, setGrokApiBase] = useState(DEFAULT_GROK_API_BASE);
  const [grokApiKeyInput, setGrokApiKeyInput] = useState('');
  const [hasGrokApiKey, setHasGrokApiKey] = useState(false);
  const [grokApiKeyMasked, setGrokApiKeyMasked] = useState('');
  const [clearGrokKey, setClearGrokKey] = useState(false);
  const [grokModel, setGrokModel] = useState(DEFAULT_GROK_MODEL);
  const [grokUseProxy, setGrokUseProxy] = useState(false);
  const [showGrokKey, setShowGrokKey] = useState(false);

  const [loading, setLoading] = useState(false);
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'info' | 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    if (!open) return;
    setFeedback(null);
    setGrokApiKeyInput('');
    setClearGrokKey(false);
    setLoading(true);
    consoleApi
      .getSettings()
      .then((data) => {
        setAuthToken(data.auth_token || '');
        setProxy(data.proxy || '');
        setProxyMode(data.proxy_mode === 'manual' ? 'manual' : 'auto');
        setGrokApiBase(data.grok_api_base || DEFAULT_GROK_API_BASE);
        setGrokModel(data.grok_model || DEFAULT_GROK_MODEL);
        setGrokUseProxy(Boolean(data.grok_use_proxy));
        setHasGrokApiKey(Boolean(data.has_grok_api_key));
        setGrokApiKeyMasked(data.grok_api_key_masked || '');
      })
      .catch((err) => {
        setFeedback({ kind: 'error', text: formatApiError(err, '读取设置失败') });
      })
      .finally(() => setLoading(false));
  }, [open]);

  if (!open) return null;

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
    try {
      const res = await consoleApi.testProxy({
        proxy: proxy.trim(),
        auth_token: authToken.trim(),
        grok_api_base: grokApiBase.trim() || DEFAULT_GROK_API_BASE,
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
      const res = await consoleApi.saveSettings({
        auth_token: authToken.trim(),
        proxy: proxy.trim(),
        proxy_mode: proxyMode,
        grok_api_base: grokApiBase.trim() || DEFAULT_GROK_API_BASE,
        grok_api_key: grokApiKeyInput.trim() || undefined,
        clear_grok_api_key: clearGrokKey && !grokApiKeyInput.trim(),
        grok_model: grokModel.trim() || DEFAULT_GROK_MODEL,
        grok_use_proxy: grokUseProxy,
      });
      setHasGrokApiKey(Boolean(res.has_grok_api_key));
      setGrokApiKeyMasked(res.grok_api_key_masked || '');
      setGrokApiKeyInput('');
      setClearGrokKey(false);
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

  return (
    <div
      id="settings-modal"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between sticky top-0 bg-white dark:bg-slate-900 z-10">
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
                    placeholder="填入 40 位左右的 auth_token，或使用浏览器扩展自动同步"
                    className="w-full pr-9 pl-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 font-mono text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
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
                  仅保存在本机 user_settings.json，用于访问 X 搜索结果及敏感内容推文。
                </p>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="cfg-proxy" className="inline-flex items-center gap-1.5 font-semibold text-slate-700 dark:text-slate-200">
                    <Globe className="w-3.5 h-3.5 text-emerald-500" />
                    <span>网络代理地址</span>
                  </label>
                  <div className="inline-flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setProxyMode('auto')}
                      className={`px-2 py-0.5 rounded-md text-[11px] border cursor-pointer ${
                        proxyMode === 'auto'
                          ? 'bg-indigo-600 border-indigo-600 text-white'
                          : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      自动同步系统
                    </button>
                    <button
                      type="button"
                      onClick={() => setProxyMode('manual')}
                      className={`px-2 py-0.5 rounded-md text-[11px] border cursor-pointer ${
                        proxyMode === 'manual'
                          ? 'bg-indigo-600 border-indigo-600 text-white'
                          : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      手动固定
                    </button>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <input
                    id="cfg-proxy"
                    type="text"
                    value={proxy}
                    onChange={(e) => {
                      setProxy(e.target.value);
                      setProxyMode('manual');
                    }}
                    placeholder="http://127.0.0.1:7890 或 socks5://127.0.0.1:7890"
                    className="flex-1 px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 font-mono text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
                  />
                  <button
                    type="button"
                    onClick={handleProbeProxy}
                    className="inline-flex items-center gap-1 px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium cursor-pointer shrink-0"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>读取系统代理</span>
                  </button>
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/30 p-3.5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="inline-flex items-center gap-1.5 font-semibold text-slate-800 dark:text-slate-100">
                    <Sparkles className="w-3.5 h-3.5 text-amber-500" />
                    <span>词库补全翻译 API（Grok / OpenAI 兼容）</span>
                  </div>
                  {hasGrokApiKey && !clearGrokKey && (
                    <span className="text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                      已配置 {grokApiKeyMasked}
                    </span>
                  )}
                </div>

                <div>
                  <label htmlFor="cfg-grok-base" className="block font-semibold text-slate-700 dark:text-slate-200 mb-1">
                    API 地址（Base URL）
                  </label>
                  <input
                    id="cfg-grok-base"
                    type="text"
                    value={grokApiBase}
                    onChange={(e) => setGrokApiBase(e.target.value)}
                    placeholder={DEFAULT_GROK_API_BASE}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <label htmlFor="cfg-grok-key" className="block font-semibold text-slate-700 dark:text-slate-200">
                      API Key
                    </label>
                    {hasGrokApiKey && !clearGrokKey && (
                      <button
                        type="button"
                        onClick={() => {
                          setClearGrokKey(true);
                          setGrokApiKeyInput('');
                        }}
                        className="text-[11px] text-rose-600 dark:text-rose-400 hover:underline cursor-pointer"
                      >
                        清除已存 Key
                      </button>
                    )}
                  </div>
                  <div className="relative">
                    <input
                      id="cfg-grok-key"
                      type={showGrokKey ? 'text' : 'password'}
                      value={grokApiKeyInput}
                      onChange={(e) => {
                        setGrokApiKeyInput(e.target.value);
                        if (e.target.value.trim()) setClearGrokKey(false);
                      }}
                      placeholder={
                        clearGrokKey
                          ? '已标记清除，保存后生效；可在此重新输入新 Key'
                          : hasGrokApiKey
                            ? `已保存 (${grokApiKeyMasked})，留空则保持不变`
                            : '填写中转站或 xAI API Key（sk-...）'
                      }
                      className="w-full pr-9 pl-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
                    />
                    <button
                      type="button"
                      onClick={() => setShowGrokKey((v) => !v)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                      title={showGrokKey ? '隐藏' : '显示'}
                    >
                      {showGrokKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 items-end">
                  <div>
                    <label htmlFor="cfg-grok-model" className="block font-semibold text-slate-700 dark:text-slate-200 mb-1">
                      模型名称
                    </label>
                    <input
                      id="cfg-grok-model"
                      type="text"
                      value={grokModel}
                      onChange={(e) => setGrokModel(e.target.value)}
                      placeholder={DEFAULT_GROK_MODEL}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
                    />
                  </div>
                  <label className="inline-flex items-center gap-2 py-2 px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 cursor-pointer select-none">
                    <input
                      id="cfg-grok-use-proxy"
                      type="checkbox"
                      checked={grokUseProxy}
                      onChange={(e) => setGrokUseProxy(e.target.checked)}
                      className="rounded border-slate-300 dark:border-slate-600 text-indigo-600 focus:ring-indigo-500"
                    />
                    <span className="text-xs font-medium text-slate-700 dark:text-slate-200">API 请求走代理</span>
                  </label>
                </div>

                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  默认关闭「API 请求走代理」（国内中转站优先直连，失败再尝试系统代理）；未配置 Key 时仅拦截新增翻译，不影响已有词库检索。
                </p>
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

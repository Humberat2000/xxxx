import React, { useEffect, useState } from 'react';
import { CheckCircle2, Eye, EyeOff, Globe, KeyRound, RefreshCw, ShieldAlert, X } from 'lucide-react';
import { consoleApi, formatApiError } from '../../api/client';

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({ open, onClose, onSaved }) => {
  const [authToken, setAuthToken] = useState('');
  const [proxy, setProxy] = useState('');
  const [proxyMode, setProxyMode] = useState<'auto' | 'manual'>('auto');
  const [showToken, setShowToken] = useState(false);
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
      const res = await consoleApi.testProxy({ proxy: proxy.trim(), auth_token: authToken.trim() });
      setFeedback({
        kind: res.ok ? 'success' : 'error',
        text: res.detail || res.summary || (res.ok ? '代理与 X 连通性检测通过' : '检测未通过'),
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
      await consoleApi.saveSettings({
        auth_token: authToken.trim(),
        proxy: proxy.trim(),
        proxy_mode: proxyMode,
      });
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
      <div className="w-full max-w-lg rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-indigo-500" />
            <h3 className="text-sm font-bold">X 登录 Token 与网络代理设置</h3>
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
                  {testing ? '检测中...' : '测试代理与 X 连通性'}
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

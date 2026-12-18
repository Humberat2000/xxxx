import React, { useEffect, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  LogOut,
  RefreshCw,
  Send,
  ShieldAlert,
  Smartphone,
  X,
} from 'lucide-react';
import { consoleApi, formatApiError } from '../../api/client';
import type { TgDialogFolder, TgDialogItem, TgSessionExportBundle, TgStatus } from '../../types/console';

interface TgAuthModalProps {
  open: boolean;
  tgStatus: TgStatus;
  onClose: () => void;
  onAuthSuccess: (payload: {
    dialogs?: TgDialogItem[];
    folders?: TgDialogFolder[];
  }) => void;
  onLoggedOut: () => void;
}

function maskSessionString(raw: string): string {
  const clean = String(raw || '').trim();
  if (clean.length <= 20) return '••••••••••••••••';
  return `${clean.slice(0, 10)}••••••••••••${clean.slice(-8)}`;
}

export const TgAuthModal: React.FC<TgAuthModalProps> = ({
  open,
  tgStatus,
  onClose,
  onAuthSuccess,
  onLoggedOut,
}) => {
  const [loginMode, setLoginMode] = useState<'phone' | 'session'>('phone');
  const [apiId, setApiId] = useState('');
  const [apiHash, setApiHash] = useState('');
  const [phoneNumber, setPhoneNumber] = useState('+86');
  const [sessionString, setSessionString] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [step, setStep] = useState<'credentials' | 'code' | 'password'>('credentials');
  const [localStepOverride, setLocalStepOverride] = useState<'credentials' | 'code' | 'password' | null>(null);
  const [loading, setLoading] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [exportingSession, setExportingSession] = useState(false);
  const [exportedSession, setExportedSession] = useState<TgSessionExportBundle | null>(null);
  const [showExportedSession, setShowExportedSession] = useState(false);
  const [copiedSession, setCopiedSession] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) {
      setExportedSession(null);
      setShowExportedSession(false);
      setCopiedSession(false);
      setError('');
      return;
    }
    setError('');
    if (tgStatus.apiIdSaved && !apiId.trim()) {
      setApiId(String(tgStatus.apiIdSaved));
    }
  }, [open, tgStatus.apiIdSaved, apiId]);

  if (!open) return null;

  const backendStage: 'credentials' | 'code' | 'password' =
    tgStatus.stage === 'awaiting_password'
      ? 'password'
      : tgStatus.stage === 'awaiting_code'
        ? 'code'
        : step;
  const activeStage = localStepOverride ?? backendStage;
  const canReuseSavedApiMeta = Boolean(tgStatus.hasSavedSession || tgStatus.apiIdConfigured);

  const handleSendCode = async (e: React.FormEvent) => {
    e.preventDefault();
    const apiIdClean = apiId.trim();
    const apiHashClean = apiHash.trim();
    const phoneClean = phoneNumber.trim().replace(/[\s-]+/g, '');
    const apiIdNum = Number(apiIdClean);
    if (!/^\d+$/.test(apiIdClean) || !Number.isInteger(apiIdNum) || apiIdNum <= 0) {
      setError('API ID 必须是正整数（可在 my.telegram.org 申请）');
      return;
    }
    if (apiHashClean.length < 16) {
      setError('请填写有效的 API Hash（至少 16 位字符）');
      return;
    }
    if (!/^\+?[0-9]{6,20}$/.test(phoneClean)) {
      setError('请填写带国际区号的手机号，例如 +8613800138000');
      return;
    }

    setLoading(true);
    setError('');
    try {
      await consoleApi.tgSendCode({
        api_id: apiIdNum,
        api_hash: apiHashClean,
        phone_number: phoneClean,
      });
      setLocalStepOverride(null);
      setStep('code');
      onAuthSuccess({});
    } catch (err) {
      setError(formatApiError(err, '发送验证码失败'));
    } finally {
      setLoading(false);
    }
  };

  const handleSessionLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    const sessionClean = sessionString.replace(/\s+/g, '');
    const apiIdClean = apiId.trim();
    const apiHashClean = apiHash.trim();

    if (!sessionClean) {
      setError('请输入有效的 Telegram StringSession 字符串');
      return;
    }
    if (!/^[A-Za-z0-9+/_=-]{40,4096}$/.test(sessionClean)) {
      setError('StringSession 格式无效，请确认已完整复制（40~4096 位 Base64 字符）');
      return;
    }

    let apiIdNum: number | undefined;
    if (apiIdClean) {
      const parsed = Number(apiIdClean);
      if (!/^\d+$/.test(apiIdClean) || !Number.isInteger(parsed) || parsed <= 0) {
        setError('API ID 必须是正整数（可在 my.telegram.org 申请）');
        return;
      }
      apiIdNum = parsed;
    } else if (!canReuseSavedApiMeta) {
      setError('首次使用 StringSession 登录请填写 API ID');
      return;
    }

    if (apiHashClean) {
      if (apiHashClean.length < 16) {
        setError('请填写有效的 API Hash（至少 16 位字符）');
        return;
      }
    } else if (!canReuseSavedApiMeta) {
      setError('首次使用 StringSession 登录请填写 API Hash');
      return;
    }

    setLoading(true);
    setError('');
    try {
      const res = await consoleApi.tgLoginWithSession({
        session_string: sessionClean,
        ...(apiIdNum ? { api_id: apiIdNum } : {}),
        ...(apiHashClean ? { api_hash: apiHashClean } : {}),
      });
      setLocalStepOverride(null);
      setSessionString('');
      onAuthSuccess({ dialogs: res.dialogs, folders: res.folders });
      onClose();
    } catch (err) {
      setError(formatApiError(err, 'StringSession 登录失败'));
    } finally {
      setLoading(false);
    }
  };

  const handleRestoreSession = async () => {
    if (restoring || loading) return;
    setRestoring(true);
    setError('');
    try {
      const res = await consoleApi.tgRestoreSession();
      setLocalStepOverride(null);
      if (res.isAuthorized) {
        onAuthSuccess({ dialogs: res.dialogs, folders: res.folders });
        onClose();
      } else {
        setError(res.lastError || '本地会话已失效，请重新登录');
      }
    } catch (err) {
      setError(formatApiError(err, '恢复本地会话失败'));
    } finally {
      setRestoring(false);
    }
  };

  const handleExportSession = async () => {
    if (exportingSession) return;
    setExportingSession(true);
    setError('');
    setCopiedSession(false);
    try {
      const bundle = await consoleApi.tgExportSession();
      if (!bundle.session_string) {
        setError('当前账号暂未生成可导出的 StringSession');
        return;
      }
      setExportedSession(bundle);
      setShowExportedSession(false);
    } catch (err) {
      setError(formatApiError(err, '导出 StringSession 失败'));
    } finally {
      setExportingSession(false);
    }
  };

  const handleCopyExportedSession = async () => {
    const val = exportedSession?.session_string || '';
    if (!val) return;
    try {
      await navigator.clipboard.writeText(val);
      setCopiedSession(true);
      window.setTimeout(() => setCopiedSession(false), 1800);
    } catch {
      setShowExportedSession(true);
      setError('剪贴板写入受限，已展开明文字符串，请手动全选复制');
    }
  };

  const handleVerifyCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');
    try {
      const res = await consoleApi.tgVerifyCode(code.trim());
      setLocalStepOverride(null);
      if (res.needsPassword) {
        setStep('password');
      } else {
        onAuthSuccess({ dialogs: res.dialogs, folders: res.folders });
        onClose();
      }
    } catch (err) {
      setError(formatApiError(err, '验证码校验失败'));
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');
    try {
      const res = await consoleApi.tgVerifyPassword(password);
      setLocalStepOverride(null);
      onAuthSuccess({ dialogs: res.dialogs, folders: res.folders });
      onClose();
    } catch (err) {
      setError(formatApiError(err, '两步验证密码错误'));
    } finally {
      setLoading(false);
    }
  };

  const handleLogout = async () => {
    setLoading(true);
    setError('');
    try {
      await consoleApi.tgLogout();
      setLocalStepOverride(null);
      setStep('credentials');
      setCode('');
      setPassword('');
      setSessionString('');
      setExportedSession(null);
      onLoggedOut();
    } catch (err) {
      setError(formatApiError(err, '退出失败'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      id="tg-auth-modal"
      className="ui-modal-backdrop fixed inset-0 z-50 flex items-center justify-center p-4 bg-zinc-950/45"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="ui-pop w-full max-w-md rounded-xl border border-[var(--ui-border-strong)] bg-[var(--ui-surface)] shadow-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-[var(--ui-border)] bg-[var(--ui-rail)] flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <span className="w-7 h-7 rounded-lg bg-[var(--ui-surface-subtle)] border border-[var(--ui-border)] flex items-center justify-center">
              <Send className="w-3.5 h-3.5 text-[var(--ui-text)]" />
            </span>
            <h3 className="text-sm font-semibold tracking-tight text-[var(--ui-text)]">
              Telegram 账号登录
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭"
            className="ui-btn-tactile p-1.5 rounded-lg text-[var(--ui-text-muted)] hover:text-[var(--ui-text)] hover:bg-[var(--ui-surface-hover)] cursor-pointer transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 text-xs">
          {tgStatus.isAuthorized ? (
            <div className="space-y-4">
              <div className="rounded-lg bg-emerald-50/75 dark:bg-emerald-950/30 border border-emerald-200/80 dark:border-emerald-900/60 p-4 flex items-start gap-3">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <p className="font-semibold text-[var(--ui-text)]">
                    已登录：{tgStatus.user?.firstName || 'Telegram 用户'}
                    {tgStatus.user?.username ? ` (@${tgStatus.user.username})` : ''}
                  </p>
                  <p className="text-[var(--ui-text-secondary)] tabular-nums">
                    已加载 {tgStatus.dialogsCount} 个对话
                  </p>
                  <p className="text-[11px] text-[var(--ui-text-muted)]">
                    登录会话已持久化保存，重启后自动恢复，也可随配置备份导出迁移。
                  </p>
                </div>
              </div>

              <div className="rounded-lg border border-[var(--ui-border)] bg-[var(--ui-rail)] p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 font-medium text-[var(--ui-text)]">
                    <KeyRound className="w-3.5 h-3.5 text-[var(--ui-text-muted)]" />
                    <span>StringSession 凭证</span>
                  </div>
                  <button
                    id="btn-tg-export-session"
                    type="button"
                    disabled={exportingSession}
                    onClick={() => void handleExportSession()}
                    className="ui-btn-tactile ui-btn-secondary inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md text-[11px] font-medium cursor-pointer"
                  >
                    <RefreshCw className={`w-3 h-3 ${exportingSession ? 'animate-spin' : ''}`} />
                    <span>{exportedSession?.session_string ? '重新读取' : '导出 / 复制 StringSession'}</span>
                  </button>
                </div>

                {exportedSession?.session_string ? (
                  <div className="space-y-2">
                    <div className="flex items-center gap-1.5">
                      <input
                        id="input-tg-exported-session"
                        type="text"
                        readOnly
                        value={
                          showExportedSession
                            ? exportedSession.session_string
                            : maskSessionString(exportedSession.session_string)
                        }
                        onClick={(e) => {
                          if (showExportedSession) e.currentTarget.select();
                        }}
                        className="ui-input-base flex-1 h-8 px-2.5 rounded-md font-mono text-[11px] text-[var(--ui-text)]"
                      />
                      <button
                        type="button"
                        onClick={() => setShowExportedSession((prev) => !prev)}
                        title={showExportedSession ? '隐藏 StringSession' : '显示 StringSession 明文'}
                        aria-label={showExportedSession ? '隐藏 StringSession' : '显示 StringSession 明文'}
                        className="ui-btn-tactile ui-btn-secondary inline-flex items-center justify-center w-8 h-8 rounded-md cursor-pointer shrink-0"
                      >
                        {showExportedSession ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                      </button>
                      <button
                        id="btn-tg-copy-session"
                        type="button"
                        onClick={() => void handleCopyExportedSession()}
                        className="ui-btn-tactile ui-btn-primary inline-flex items-center gap-1 h-8 px-2.5 rounded-md text-[11px] font-medium cursor-pointer shrink-0"
                      >
                        {copiedSession ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                        <span>{copiedSession ? '已复制' : '复制'}</span>
                      </button>
                    </div>
                    <p className="text-[11px] text-[var(--ui-text-muted)] font-mono">
                      API ID: {exportedSession.api_id || tgStatus.apiIdSaved || '—'}
                      {exportedSession.phone_masked ? ` · ${exportedSession.phone_masked}` : ''}
                    </p>
                  </div>
                ) : (
                  <p className="text-[11px] text-[var(--ui-text-muted)] leading-relaxed">
                    点击右上按钮可按需读取当前会话的 StringSession，用于免验证码迁移或快速登录（请妥善保管，切勿泄露）。
                  </p>
                )}
              </div>

              {error && (
                <div className="rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 px-3 py-2 text-rose-700 dark:text-rose-300">
                  {error}
                </div>
              )}

              <div className="flex items-center justify-between gap-2 pt-3 border-t border-[var(--ui-border)]">
                <button
                  type="button"
                  disabled={loading}
                  onClick={handleLogout}
                  className="ui-btn-tactile inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg border border-rose-200 dark:border-rose-900/60 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 font-medium cursor-pointer transition-colors"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>退出当前账号</span>
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="ui-btn-tactile ui-btn-primary h-9 px-4 rounded-lg font-medium cursor-pointer"
                >
                  完成
                </button>
              </div>
            </div>
          ) : activeStage === 'code' ? (
            <form onSubmit={handleVerifyCode} className="space-y-4">
              <p className="text-[var(--ui-text-secondary)] leading-relaxed">
                已向手机号 <span className="font-mono font-medium text-[var(--ui-text)]">{tgStatus.phoneMasked || phoneNumber}</span> 的 Telegram 客户端发送登录验证码，请输入收到的 5 位数字：
              </p>
              <input
                type="text"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="输入 Telegram 登录验证码"
                autoFocus
                className="ui-input-base w-full h-10 px-3.5 rounded-lg font-mono text-sm tracking-widest placeholder:text-[var(--ui-text-muted)]"
              />
              {error && (
                <div className="rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 px-3 py-2 flex items-start gap-2 text-rose-700 dark:text-rose-300">
                  <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{error}</span>
                </div>
              )}
              <div className="flex justify-between items-center gap-2 pt-3 border-t border-[var(--ui-border)]">
                <button
                  type="button"
                  onClick={() => {
                    setLocalStepOverride('credentials');
                    setStep('credentials');
                    setError('');
                  }}
                  className="ui-btn-tactile ui-btn-secondary h-9 px-3 rounded-lg cursor-pointer"
                >
                  返回上一步
                </button>
                <button
                  type="submit"
                  disabled={loading || !code.trim()}
                  className="ui-btn-tactile ui-btn-primary h-9 px-4 rounded-lg font-medium cursor-pointer"
                >
                  {loading ? '验证中...' : '验证并登录'}
                </button>
              </div>
            </form>
          ) : activeStage === 'password' ? (
            <form onSubmit={handleVerifyPassword} className="space-y-4">
              <p className="text-[var(--ui-text-secondary)] leading-relaxed">
                您的 Telegram 账号开启了两步验证 (2FA)，请输入云端密码完成登录：
              </p>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="输入 Telegram 两步验证密码"
                autoFocus
                className="ui-input-base w-full h-10 px-3.5 rounded-lg text-xs placeholder:text-[var(--ui-text-muted)]"
              />
              {error && (
                <div className="rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 px-3 py-2 text-rose-700 dark:text-rose-300">
                  {error}
                </div>
              )}
              <div className="flex justify-between items-center gap-2 pt-3 border-t border-[var(--ui-border)]">
                <button
                  type="button"
                  onClick={() => {
                    setLocalStepOverride('credentials');
                    setStep('credentials');
                    setError('');
                  }}
                  className="ui-btn-tactile ui-btn-secondary h-9 px-3 rounded-lg cursor-pointer"
                >
                  返回上一步
                </button>
                <button
                  type="submit"
                  disabled={loading || !password}
                  className="ui-btn-tactile ui-btn-primary h-9 px-4 rounded-lg font-medium cursor-pointer"
                >
                  {loading ? '解锁中...' : '确认两步验证'}
                </button>
              </div>
            </form>
          ) : (
            <div className="space-y-3.5">
              {tgStatus.hasSavedSession && (
                <div className="rounded-lg border border-[var(--ui-border)] bg-[var(--ui-rail)] px-3.5 py-2.5 flex items-center justify-between gap-2.5">
                  <div className="min-w-0 flex items-center gap-2">
                    <KeyRound className="w-3.5 h-3.5 text-[var(--ui-accent-text)] shrink-0" />
                    <span className="text-[var(--ui-text-secondary)] truncate">
                      检测到本地已保存的 TG 会话
                      {tgStatus.phoneMasked ? ` (${tgStatus.phoneMasked})` : ''}
                    </span>
                  </div>
                  <button
                    id="btn-tg-restore-session"
                    type="button"
                    disabled={restoring || loading}
                    onClick={() => void handleRestoreSession()}
                    className="ui-btn-tactile ui-btn-primary inline-flex items-center gap-1 h-7 px-2.5 rounded-md text-[11px] font-medium cursor-pointer shrink-0"
                  >
                    <RefreshCw className={`w-3 h-3 ${restoring ? 'animate-spin' : ''}`} />
                    <span>{restoring ? '恢复中...' : '一键恢复登录'}</span>
                  </button>
                </div>
              )}

              <div
                role="tablist"
                aria-label="Telegram 登录方式"
                className="grid grid-cols-2 p-0.5 rounded-lg bg-[var(--ui-surface-subtle)] border border-[var(--ui-border)]"
              >
                <button
                  id="tab-tg-login-phone"
                  type="button"
                  role="tab"
                  aria-selected={loginMode === 'phone'}
                  onClick={() => {
                    setLoginMode('phone');
                    setError('');
                  }}
                  className={`inline-flex items-center justify-center gap-1.5 h-8 rounded-md text-xs font-medium cursor-pointer transition-colors ${
                    loginMode === 'phone'
                      ? 'bg-[var(--ui-surface)] text-[var(--ui-text)] shadow-xs'
                      : 'text-[var(--ui-text-muted)] hover:text-[var(--ui-text)]'
                  }`}
                >
                  <Smartphone className="w-3.5 h-3.5" />
                  <span>手机号验证码登录</span>
                </button>
                <button
                  id="tab-tg-login-session"
                  type="button"
                  role="tab"
                  aria-selected={loginMode === 'session'}
                  onClick={() => {
                    setLoginMode('session');
                    setError('');
                  }}
                  className={`inline-flex items-center justify-center gap-1.5 h-8 rounded-md text-xs font-medium cursor-pointer transition-colors ${
                    loginMode === 'session'
                      ? 'bg-[var(--ui-surface)] text-[var(--ui-text)] shadow-xs'
                      : 'text-[var(--ui-text-muted)] hover:text-[var(--ui-text)]'
                  }`}
                >
                  <KeyRound className="w-3.5 h-3.5" />
                  <span>StringSession 登录</span>
                </button>
              </div>

              <form
                onSubmit={loginMode === 'phone' ? handleSendCode : handleSessionLogin}
                className="space-y-3.5"
              >
                <div>
                  <label className="block font-medium text-[var(--ui-text-secondary)] mb-1.5">
                    API ID
                    {loginMode === 'session' && canReuseSavedApiMeta && (
                      <span className="ml-1.5 font-normal text-[11px] text-[var(--ui-text-muted)]">
                        (已保存可留空)
                      </span>
                    )}
                  </label>
                  <input
                    id="input-tg-api-id"
                    type="text"
                    value={apiId}
                    onChange={(e) => setApiId(e.target.value)}
                    placeholder="API ID"
                    className="ui-input-base w-full h-10 px-3 rounded-lg font-mono placeholder:text-[var(--ui-text-muted)]"
                  />
                </div>
                <div>
                  <label className="block font-medium text-[var(--ui-text-secondary)] mb-1.5">
                    API Hash
                    {loginMode === 'session' && canReuseSavedApiMeta && (
                      <span className="ml-1.5 font-normal text-[11px] text-[var(--ui-text-muted)]">
                        (已保存可留空)
                      </span>
                    )}
                  </label>
                  <input
                    id="input-tg-api-hash"
                    type="text"
                    value={apiHash}
                    onChange={(e) => setApiHash(e.target.value)}
                    placeholder={
                      loginMode === 'session' && canReuseSavedApiMeta
                        ? '留空则复用已保存的 API Hash'
                        : 'API Hash'
                    }
                    className="ui-input-base w-full h-10 px-3 rounded-lg font-mono placeholder:text-[var(--ui-text-muted)]"
                  />
                </div>

                {loginMode === 'phone' ? (
                  <div>
                    <label className="block font-medium text-[var(--ui-text-secondary)] mb-1.5">
                      手机号
                    </label>
                    <input
                      id="input-tg-phone"
                      type="text"
                      value={phoneNumber}
                      onChange={(e) => setPhoneNumber(e.target.value)}
                      placeholder="+8613800138000"
                      className="ui-input-base w-full h-10 px-3 rounded-lg font-mono placeholder:text-[var(--ui-text-muted)]"
                    />
                  </div>
                ) : (
                  <div>
                    <label className="block font-medium text-[var(--ui-text-secondary)] mb-1.5">
                      StringSession
                    </label>
                    <textarea
                      id="input-tg-session-string"
                      value={sessionString}
                      onChange={(e) => setSessionString(e.target.value)}
                      rows={3}
                      placeholder="粘贴 Telethon / GramJS StringSession 字符串，免收验证码直接登录"
                      className="ui-input-base ui-scroll w-full p-2.5 rounded-lg font-mono text-[11px] leading-relaxed placeholder:text-[var(--ui-text-muted)] resize-y"
                    />
                  </div>
                )}

                {error && (
                  <div className="rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 px-3 py-2 flex items-start gap-2 text-rose-700 dark:text-rose-300">
                    <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{error}</span>
                  </div>
                )}

                <div className="flex justify-end gap-2 pt-3 border-t border-[var(--ui-border)]">
                  <button
                    type="button"
                    onClick={onClose}
                    className="ui-btn-tactile ui-btn-secondary h-9 px-3.5 rounded-lg cursor-pointer"
                  >
                    取消
                  </button>
                  <button
                    id="btn-tg-submit-auth"
                    type="submit"
                    disabled={loading || restoring}
                    className="ui-btn-tactile ui-btn-primary h-9 px-4 rounded-lg font-medium cursor-pointer"
                  >
                    {loginMode === 'phone'
                      ? loading
                        ? '发送中...'
                        : '发送登录验证码'
                      : loading
                        ? '登录中...'
                        : '使用 StringSession 登录'}
                  </button>
                </div>
              </form>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};


import React, { useState } from 'react';
import { CheckCircle2, LogOut, Send, ShieldAlert, X } from 'lucide-react';
import { consoleApi, formatApiError } from '../../api/client';
import type { TgDialogFolder, TgDialogItem, TgStatus } from '../../types/console';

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

export const TgAuthModal: React.FC<TgAuthModalProps> = ({
  open,
  tgStatus,
  onClose,
  onAuthSuccess,
  onLoggedOut,
}) => {
  const [apiId, setApiId] = useState('');
  const [apiHash, setApiHash] = useState('');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [step, setStep] = useState<'credentials' | 'code' | 'password'>('credentials');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  if (!open) return null;

  const activeStage =
    tgStatus.stage === 'awaiting_password'
      ? 'password'
      : tgStatus.stage === 'awaiting_code'
        ? 'code'
        : step;

  const handleSendCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');
    try {
      await consoleApi.tgSendCode({
        api_id: Number(apiId.trim()),
        api_hash: apiHash.trim(),
        phone_number: phoneNumber.trim(),
      });
      setStep('code');
      onAuthSuccess({});
    } catch (err) {
      setError(formatApiError(err, '发送验证码失败'));
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');
    try {
      const res = await consoleApi.tgVerifyCode(code.trim());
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
      setStep('credentials');
      setCode('');
      setPassword('');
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
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Send className="w-4 h-4 text-sky-500" />
            <h3 className="text-sm font-bold">Telegram MTProto 账号登录</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 text-xs">
          {tgStatus.isAuthorized ? (
            <div className="space-y-4">
              <div className="rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 p-4 flex items-start gap-3">
                <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <p className="font-bold text-emerald-900 dark:text-emerald-200">
                    已登录：{tgStatus.user?.firstName || 'Telegram 用户'}
                    {tgStatus.user?.username ? ` (@${tgStatus.user.username})` : ''}
                  </p>
                  <p className="text-emerald-800/80 dark:text-emerald-300/80">
                    当前已加载 {tgStatus.dialogsCount} 个群组与频道对话，可以直接返回控制台选择下载范围。
                  </p>
                </div>
              </div>

              {error && (
                <div className="rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 px-3 py-2 text-rose-700 dark:text-rose-300">
                  {error}
                </div>
              )}

              <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  disabled={loading}
                  onClick={handleLogout}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-rose-200 dark:border-rose-900/60 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 font-medium cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>退出当前账号</span>
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white font-semibold cursor-pointer"
                >
                  完成
                </button>
              </div>
            </div>
          ) : activeStage === 'code' ? (
            <form onSubmit={handleVerifyCode} className="space-y-4">
              <p className="text-slate-600 dark:text-slate-300">
                已向手机号 <span className="font-mono font-semibold">{tgStatus.phoneMasked || phoneNumber}</span> 的 Telegram 客户端发送登录验证码，请输入收到的 5 位数字：
              </p>
              <input
                type="text"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="输入 Telegram 登录验证码"
                autoFocus
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 font-mono text-sm tracking-widest"
              />
              {error && (
                <div className="rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 px-3 py-2 flex items-start gap-2 text-rose-700 dark:text-rose-300">
                  <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{error}</span>
                </div>
              )}
              <div className="flex justify-between items-center gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setStep('credentials')}
                  className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 cursor-pointer"
                >
                  返回上一步
                </button>
                <button
                  type="submit"
                  disabled={loading || !code.trim()}
                  className="px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white font-semibold disabled:opacity-50 cursor-pointer"
                >
                  {loading ? '验证中...' : '验证并登录'}
                </button>
              </div>
            </form>
          ) : activeStage === 'password' ? (
            <form onSubmit={handleVerifyPassword} className="space-y-4">
              <p className="text-slate-600 dark:text-slate-300">
                您的 Telegram 账号开启了两步验证 (2FA)，请输入云端密码完成登录：
              </p>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="输入 Telegram 两步验证密码"
                autoFocus
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-xs"
              />
              {error && (
                <div className="rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 px-3 py-2 text-rose-700 dark:text-rose-300">
                  {error}
                </div>
              )}
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="submit"
                  disabled={loading || !password}
                  className="px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white font-semibold disabled:opacity-50 cursor-pointer"
                >
                  {loading ? '解锁中...' : '确认两步验证'}
                </button>
              </div>
            </form>
          ) : (
            <form onSubmit={handleSendCode} className="space-y-3.5">
              <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                请填入在 <span className="font-mono font-semibold">my.telegram.org</span> 申请的 API ID、API Hash 以及带国际区号的手机号。
              </p>
              <div>
                <label className="block font-semibold mb-1">API ID</label>
                <input
                  type="text"
                  value={apiId}
                  onChange={(e) => setApiId(e.target.value)}
                  placeholder="例如：12345678"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 font-mono"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">API Hash</label>
                <input
                  type="text"
                  value={apiHash}
                  onChange={(e) => setApiHash(e.target.value)}
                  placeholder="32 位字母数字字符串"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 font-mono"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">手机号 (含国际区号)</label>
                <input
                  type="text"
                  value={phoneNumber}
                  onChange={(e) => setPhoneNumber(e.target.value)}
                  placeholder="+8613800138000"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 font-mono"
                />
              </div>
              {error && (
                <div className="rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 px-3 py-2 flex items-start gap-2 text-rose-700 dark:text-rose-300">
                  <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{error}</span>
                </div>
              )}
              <div className="flex justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={loading}
                  className="px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white font-semibold disabled:opacity-50 cursor-pointer"
                >
                  {loading ? '发送中...' : '发送登录验证码'}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};

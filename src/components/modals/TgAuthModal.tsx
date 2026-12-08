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
  const [localStepOverride, setLocalStepOverride] = useState<'credentials' | 'code' | 'password' | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  if (!open) return null;

  const backendStage: 'credentials' | 'code' | 'password' =
    tgStatus.stage === 'awaiting_password'
      ? 'password'
      : tgStatus.stage === 'awaiting_code'
        ? 'code'
        : step;
  const activeStage = localStepOverride ?? backendStage;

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
      className="ui-modal-backdrop fixed inset-0 z-50 flex items-center justify-center p-4 bg-stone-950/50 backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="ui-pop w-full max-w-md rounded-xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-[#1C1B19] shadow-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-stone-200 dark:border-stone-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Send className="w-4 h-4 text-[#C96442] dark:text-[#D97757]" />
            <h3 className="text-sm font-semibold tracking-tight text-stone-900 dark:text-stone-100">
              Telegram 账号登录
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-stone-400 hover:text-stone-700 dark:hover:text-stone-200 hover:bg-stone-100 dark:hover:bg-stone-800 cursor-pointer transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 text-xs">
          {tgStatus.isAuthorized ? (
            <div className="space-y-4">
              <div className="rounded-lg bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200/80 dark:border-emerald-900/60 p-4 flex items-start gap-3">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <p className="font-semibold text-stone-900 dark:text-stone-100">
                    已登录：{tgStatus.user?.firstName || 'Telegram 用户'}
                    {tgStatus.user?.username ? ` (@${tgStatus.user.username})` : ''}
                  </p>
                  <p className="text-stone-600 dark:text-stone-400 tabular-nums">
                    已加载 {tgStatus.dialogsCount} 个对话
                  </p>
                </div>
              </div>

              {error && (
                <div className="rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 px-3 py-2 text-rose-700 dark:text-rose-300">
                  {error}
                </div>
              )}

              <div className="flex items-center justify-between gap-2 pt-3 border-t border-stone-100 dark:border-stone-800">
                <button
                  type="button"
                  disabled={loading}
                  onClick={handleLogout}
                  className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg border border-rose-200 dark:border-rose-900/60 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 font-medium cursor-pointer transition-colors"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>退出当前账号</span>
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="h-9 px-4 rounded-lg bg-[#C96442] hover:bg-[#B55535] dark:bg-[#D97757] dark:hover:bg-[#E08466] text-white font-medium cursor-pointer transition-colors"
                >
                  完成
                </button>
              </div>
            </div>
          ) : activeStage === 'code' ? (
            <form onSubmit={handleVerifyCode} className="space-y-4">
              <p className="text-stone-600 dark:text-stone-400 leading-relaxed">
                已向手机号 <span className="font-mono font-medium text-stone-900 dark:text-stone-100">{tgStatus.phoneMasked || phoneNumber}</span> 的 Telegram 客户端发送登录验证码，请输入收到的 5 位数字：
              </p>
              <input
                type="text"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="输入 Telegram 登录验证码"
                autoFocus
                className="w-full h-10 px-3.5 rounded-lg border border-stone-200 dark:border-stone-700/80 bg-stone-50/70 dark:bg-[#161513] font-mono text-sm tracking-widest text-stone-900 dark:text-stone-100 focus:outline-none focus:border-[#C96442] dark:focus:border-[#D97757]"
              />
              {error && (
                <div className="rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 px-3 py-2 flex items-start gap-2 text-rose-700 dark:text-rose-300">
                  <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{error}</span>
                </div>
              )}
              <div className="flex justify-between items-center gap-2 pt-3 border-t border-stone-100 dark:border-stone-800">
                <button
                  type="button"
                  onClick={() => {
                    setLocalStepOverride('credentials');
                    setStep('credentials');
                    setError('');
                  }}
                  className="h-9 px-3 rounded-lg border border-stone-200 dark:border-stone-700/80 text-stone-600 dark:text-stone-300 hover:bg-stone-50 dark:hover:bg-stone-800 cursor-pointer transition-colors"
                >
                  返回上一步
                </button>
                <button
                  type="submit"
                  disabled={loading || !code.trim()}
                  className="h-9 px-4 rounded-lg bg-[#C96442] hover:bg-[#B55535] dark:bg-[#D97757] dark:hover:bg-[#E08466] text-white font-medium disabled:opacity-45 cursor-pointer transition-colors"
                >
                  {loading ? '验证中...' : '验证并登录'}
                </button>
              </div>
            </form>
          ) : activeStage === 'password' ? (
            <form onSubmit={handleVerifyPassword} className="space-y-4">
              <p className="text-stone-600 dark:text-stone-400 leading-relaxed">
                您的 Telegram 账号开启了两步验证 (2FA)，请输入云端密码完成登录：
              </p>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="输入 Telegram 两步验证密码"
                autoFocus
                className="w-full h-10 px-3.5 rounded-lg border border-stone-200 dark:border-stone-700/80 bg-stone-50/70 dark:bg-[#161513] text-xs text-stone-900 dark:text-stone-100 focus:outline-none focus:border-[#C96442] dark:focus:border-[#D97757]"
              />
              {error && (
                <div className="rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 px-3 py-2 text-rose-700 dark:text-rose-300">
                  {error}
                </div>
              )}
              <div className="flex justify-between items-center gap-2 pt-3 border-t border-stone-100 dark:border-stone-800">
                <button
                  type="button"
                  onClick={() => {
                    setLocalStepOverride('credentials');
                    setStep('credentials');
                    setError('');
                  }}
                  className="h-9 px-3 rounded-lg border border-stone-200 dark:border-stone-700/80 text-stone-600 dark:text-stone-300 hover:bg-stone-50 dark:hover:bg-stone-800 cursor-pointer transition-colors"
                >
                  返回上一步
                </button>
                <button
                  type="submit"
                  disabled={loading || !password}
                  className="h-9 px-4 rounded-lg bg-[#C96442] hover:bg-[#B55535] dark:bg-[#D97757] dark:hover:bg-[#E08466] text-white font-medium disabled:opacity-45 cursor-pointer transition-colors"
                >
                  {loading ? '解锁中...' : '确认两步验证'}
                </button>
              </div>
            </form>
          ) : (
            <form onSubmit={handleSendCode} className="space-y-3.5">
              <div>
                <label className="block font-medium text-stone-700 dark:text-stone-300 mb-1.5">
                  API ID
                </label>
                <input
                  type="text"
                  value={apiId}
                  onChange={(e) => setApiId(e.target.value)}
                  placeholder="API ID"
                  className="w-full h-10 px-3 rounded-lg border border-stone-200 dark:border-stone-700/80 bg-stone-50/70 dark:bg-[#161513] font-mono text-stone-900 dark:text-stone-100 focus:outline-none focus:border-[#C96442] dark:focus:border-[#D97757]"
                />
              </div>
              <div>
                <label className="block font-medium text-stone-700 dark:text-stone-300 mb-1.5">
                  API Hash
                </label>
                <input
                  type="text"
                  value={apiHash}
                  onChange={(e) => setApiHash(e.target.value)}
                  placeholder="API Hash"
                  className="w-full h-10 px-3 rounded-lg border border-stone-200 dark:border-stone-700/80 bg-stone-50/70 dark:bg-[#161513] font-mono text-stone-900 dark:text-stone-100 focus:outline-none focus:border-[#C96442] dark:focus:border-[#D97757]"
                />
              </div>
              <div>
                <label className="block font-medium text-stone-700 dark:text-stone-300 mb-1.5">
                  手机号
                </label>
                <input
                  type="text"
                  value={phoneNumber}
                  onChange={(e) => setPhoneNumber(e.target.value)}
                  placeholder="+8613800138000"
                  className="w-full h-10 px-3 rounded-lg border border-stone-200 dark:border-stone-700/80 bg-stone-50/70 dark:bg-[#161513] font-mono text-stone-900 dark:text-stone-100 focus:outline-none focus:border-[#C96442] dark:focus:border-[#D97757]"
                />
              </div>
              {error && (
                <div className="rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 px-3 py-2 flex items-start gap-2 text-rose-700 dark:text-rose-300">
                  <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{error}</span>
                </div>
              )}
              <div className="flex justify-end gap-2 pt-3 border-t border-stone-100 dark:border-stone-800">
                <button
                  type="button"
                  onClick={onClose}
                  className="h-9 px-3.5 rounded-lg border border-stone-200 dark:border-stone-700/80 text-stone-700 dark:text-stone-300 hover:bg-stone-50 dark:hover:bg-stone-800 cursor-pointer transition-colors"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={loading}
                  className="h-9 px-4 rounded-lg bg-[#C96442] hover:bg-[#B55535] dark:bg-[#D97757] dark:hover:bg-[#E08466] text-white font-medium disabled:opacity-45 cursor-pointer transition-colors"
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

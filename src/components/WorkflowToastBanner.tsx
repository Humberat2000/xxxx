import React from 'react';
import { AlertCircle, AlertTriangle, ArrowRight, CheckCircle2, Info, X } from 'lucide-react';

export type WorkflowToastTone = 'info' | 'success' | 'warning' | 'error';

export interface WorkflowToastItem {
  id: string;
  tone: WorkflowToastTone;
  title?: string;
  message: string;
  actionLabel?: string;
  onAction?: () => void;
  secondaryLabel?: string;
  onSecondary?: () => void;
}

interface WorkflowToastBannerProps {
  toast: WorkflowToastItem | null;
  onDismiss: () => void;
}

const TONE_STYLES: Record<
  WorkflowToastTone,
  {
    wrapper: string;
    icon: React.ReactNode;
    primaryBtn: string;
  }
> = {
  info: {
    wrapper:
      'border-[var(--ui-border-strong)] bg-[var(--ui-surface)] text-[var(--ui-text)]',
    icon: <Info className="w-4 h-4 text-[var(--ui-accent-text)] shrink-0 mt-0.5" />,
    primaryBtn:
      'bg-[var(--ui-accent)] hover:bg-[var(--ui-accent-hover)] text-white',
  },
  success: {
    wrapper:
      'border-emerald-300/90 dark:border-emerald-800/80 bg-[var(--ui-surface)] text-[var(--ui-text)]',
    icon: <CheckCircle2 className="w-4 h-4 text-[var(--ui-success)] shrink-0 mt-0.5" />,
    primaryBtn:
      'bg-emerald-600 hover:bg-emerald-700 text-white',
  },
  warning: {
    wrapper:
      'border-amber-300/90 dark:border-amber-700/80 bg-amber-50 dark:bg-[#19140E] text-amber-950 dark:text-amber-100',
    icon: <AlertTriangle className="w-4 h-4 text-[var(--ui-warning)] shrink-0 mt-0.5" />,
    primaryBtn:
      'bg-amber-600 hover:bg-amber-700 text-white',
  },
  error: {
    wrapper:
      'border-rose-300/90 dark:border-rose-800/80 bg-rose-50 dark:bg-[#1A1012] text-rose-950 dark:text-rose-100',
    icon: <AlertCircle className="w-4 h-4 text-[var(--ui-danger)] shrink-0 mt-0.5" />,
    primaryBtn:
      'bg-rose-600 hover:bg-rose-700 text-white',
  },
};

export const WorkflowToastBanner: React.FC<WorkflowToastBannerProps> = ({ toast, onDismiss }) => {
  if (!toast) return null;
  const style = TONE_STYLES[toast.tone];

  return (
    <div
      id="workflow-toast-banner"
      role={toast.tone === 'error' ? 'alert' : 'status'}
      aria-live="polite"
      className="fixed bottom-4 left-1/2 -translate-x-1/2 z-[65] w-[calc(100vw-2rem)] max-w-lg pointer-events-none"
    >
      <div
        className={`ui-pop pointer-events-auto rounded-xl border shadow-lg px-3.5 py-2.5 flex items-start gap-2.5 text-xs ${style.wrapper}`}
      >
        {style.icon}
        <div className="min-w-0 flex-1 space-y-1.5">
          {toast.title && <div className="font-semibold leading-snug">{toast.title}</div>}
          <p className="leading-relaxed opacity-90 break-words">{toast.message}</p>
          {(toast.actionLabel || toast.secondaryLabel) && (
            <div className="flex flex-wrap items-center gap-2 pt-0.5">
              {toast.actionLabel && toast.onAction && (
                <button
                  id="btn-toast-primary-action"
                  type="button"
                  onClick={() => {
                    toast.onAction?.();
                    onDismiss();
                  }}
                  className={`ui-btn-tactile inline-flex items-center gap-1 h-7 px-2.5 rounded-md font-medium cursor-pointer shadow-xs transition-colors ${style.primaryBtn}`}
                >
                  <span>{toast.actionLabel}</span>
                  <ArrowRight className="w-3 h-3" />
                </button>
              )}
              {toast.secondaryLabel && toast.onSecondary && (
                <button
                  type="button"
                  onClick={() => {
                    toast.onSecondary?.();
                    onDismiss();
                  }}
                  className="ui-btn-tactile h-7 px-2.5 rounded-md border border-current/20 hover:bg-black/5 dark:hover:bg-white/10 font-medium cursor-pointer transition-colors"
                >
                  {toast.secondaryLabel}
                </button>
              )}
            </div>
          )}
        </div>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="关闭提示"
          className="p-1 rounded-md opacity-60 hover:opacity-100 hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer shrink-0 transition-opacity"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
};

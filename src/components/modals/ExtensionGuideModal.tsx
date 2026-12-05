import React from 'react';
import { Puzzle, X } from 'lucide-react';

interface ExtensionGuideModalProps {
  open: boolean;
  onClose: () => void;
}

export const ExtensionGuideModal: React.FC<ExtensionGuideModalProps> = ({ open, onClose }) => {
  if (!open) return null;

  return (
    <div
      id="extension-guide-modal"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-lg rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Puzzle className="w-4 h-4 text-indigo-500" />
            <h3 className="text-sm font-bold">Chrome / Edge 联动分屏扩展安装指南</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-3 text-xs leading-relaxed text-slate-700 dark:text-slate-300">
          <p>
            安装本项目自带的 <span className="font-mono font-semibold text-indigo-600 dark:text-indigo-400">chrome_extension</span> 扩展后，您可以直接在日常使用的 Chrome / Edge 浏览器中实现：
          </p>
          <ul className="list-disc pl-5 space-y-1.5">
            <li>一键读取已登录的 X 账号 <span className="font-mono">auth_token</span> 并同步回控制台，免手动抓包。</li>
            <li>左右分屏或同窗双标签打开 X，在控制台修改关键词时自动同步刷新 X 页面搜索结果。</li>
            <li>自动屏蔽 X「内容警告 / 潜在敏感内容」遮罩与模糊拦截，所有媒体图片与视频直接清晰展示。</li>
            <li>鼠标悬停在 X 推文或趋势的 <span className="font-mono">#标签</span> 上时浮现 <span className="font-mono">+ 词库</span> 按钮，点击即可全四语查重并自动补齐三语收录进控制台词库。</li>
          </ul>
          <div className="rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 p-3.5 space-y-1.5">
            <p className="font-bold text-slate-900 dark:text-slate-100">安装 / 更新步骤：</p>
            <ol className="list-decimal pl-5 space-y-1">
              <li>在 Chrome 或 Edge 地址栏打开 <span className="font-mono">chrome://extensions</span>（Edge 为 <span className="font-mono">edge://extensions</span>）。</li>
              <li>打开右上角的「开发者模式」开关。</li>
              <li>点击左上角「加载已解压的扩展程序」，选择项目目录中的 <span className="font-mono font-semibold">chrome_extension</span> 文件夹（若已安装过旧版，点击扩展卡片右下角刷新按钮即可）。</li>
              <li>刷新 X 页面与本控制台页面，即可生效并自动屏蔽内容警告。</li>
            </ol>
          </div>
          <div className="flex justify-end pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl bg-slate-900 dark:bg-indigo-600 text-white font-semibold cursor-pointer"
            >
              我知道了
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

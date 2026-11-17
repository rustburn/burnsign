import React from 'react';
import { AlertCircle } from './Icons.tsx';

interface CloudSyncBannerProps {
  entityLabel: '印章' | '合同' | '账号';
  pendingCount: number;
  isCloudSynced: boolean;
  isSyncingCloud?: boolean;
  onRetryCloudSync?: () => Promise<void>;
  canSync?: boolean;
  pendingTitle?: string;
  pendingDescription?: string;
  retryButtonLabel?: string;
  syncingButtonLabel?: string;
}

export const CloudSyncBanner: React.FC<CloudSyncBannerProps> = ({
  entityLabel,
  pendingCount,
  isCloudSynced,
  isSyncingCloud = false,
  onRetryCloudSync,
  canSync = true,
  pendingTitle,
  pendingDescription,
  retryButtonLabel = '立即同步至服务端',
  syncingButtonLabel = '正在同步至 SQLite...',
}) => {
  if (isCloudSynced && pendingCount === 0) {
    return null;
  }

  const title =
    pendingCount > 0
      ? pendingTitle || `当前有 ${pendingCount} 项${entityLabel}变更尚未同步至 SQLite 服务端`
      : 'SQLite 本地服务端暂未连接（当前显示浏览器缓存）';

  const description =
    pendingCount > 0
      ? pendingDescription ||
        `未提交的${entityLabel}变更已暂存在本地浏览器中，待服务端恢复连接后可点击右侧按钮立即写入 SQLite 数据库与文件目录。`
      : `当前暂无待提交的${entityLabel}修改；服务端恢复连接后可点击右侧按钮重新同步最新数据。`;

  return (
    <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
      <div className="flex items-start gap-2.5 text-xs text-amber-900">
        <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
        <div>
          <p className="font-semibold">{title}</p>
          <p className="text-[11px] text-amber-700 mt-0.5 leading-relaxed">{description}</p>
        </div>
      </div>

      <div className="flex items-center gap-2 shrink-0 flex-wrap">
        {canSync && onRetryCloudSync && (
          <button
            type="button"
            disabled={isSyncingCloud}
            onClick={() => {
              void onRetryCloudSync();
            }}
            className="px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 disabled:opacity-60 text-white text-xs font-semibold transition-colors"
          >
            {isSyncingCloud
              ? syncingButtonLabel
              : pendingCount > 0
                ? retryButtonLabel
                : '重新连接服务端'}
          </button>
        )}
      </div>
    </div>
  );
};

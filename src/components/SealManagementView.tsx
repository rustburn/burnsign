import React, { useState } from 'react';
import { Seal, User } from '../types/index.ts';
import { Shield, Upload, Sparkles, Plus, Check, Clock, Eye, AlertTriangle, Users } from './Icons.tsx';
import { SealUploadModal } from './SealUploadModal.tsx';
import { SealGeneratorModal } from './SealGeneratorModal.tsx';
import { CloudSyncBanner } from './CloudSyncBanner.tsx';
import { processSealImageDetailed } from '../utils/imageProcessing.ts';
import { pxToMm } from '../utils/sealSizeCore.ts';

interface SealManagementViewProps {
  seals: Seal[];
  users: User[];
  currentUser: User;
  onAddSeal: (seal: Omit<Seal, 'id' | 'createdAt' | 'usageCount'>) => void;
  onUpdateSeal: (seal: Seal) => void;
  onDeleteSeal: (sealId: string) => void;
  isCloudSynced?: boolean;
  pendingSyncSealIds?: string[];
  onRetryCloudSync?: () => Promise<void>;
  isSyncingCloud?: boolean;
}

export const SealManagementView: React.FC<SealManagementViewProps> = ({
  seals,
  users,
  currentUser,
  onAddSeal,
  onUpdateSeal,
  onDeleteSeal,
  isCloudSynced = true,
  pendingSyncSealIds = [],
  onRetryCloudSync,
  isSyncingCloud = false,
}) => {
  const [isUploadModalOpen, setIsUploadModalOpen] = useState(false);
  const [isGeneratorModalOpen, setIsGeneratorModalOpen] = useState(false);
  const [editingAuthSealId, setEditingAuthSealId] = useState<string | null>(null);
  const [processingSealId, setProcessingSealId] = useState<string | null>(null);

  const isAdmin = currentUser.role === 'admin';

  const handleToggleStatus = (seal: Seal) => {
    if (!isAdmin) return;
    const nextStatus = seal.status === 'active' ? 'suspended' : 'active';
    onUpdateSeal({
      ...seal,
      status: nextStatus,
    });
  };

  const safeSeals = Array.isArray(seals) ? seals : [];
  const safeUsers = Array.isArray(users) ? users : [];
  const currentUserSealIds = Array.isArray(currentUser?.authorizedSealIds)
    ? currentUser.authorizedSealIds
    : [];

  const handleToggleUserAuth = (seal: Seal, userId: string) => {
    const existingAuth = Array.isArray(seal.authorizedUserIds) ? seal.authorizedUserIds : [];
    const nextAuth = existingAuth.includes(userId)
      ? existingAuth.filter(id => id !== userId)
      : [...existingAuth, userId];
    onUpdateSeal({
      ...seal,
      authorizedUserIds: nextAuth,
    });
  };

  const handleQuickTransparentizeSeal = async (seal: Seal) => {
    if (!isAdmin || processingSealId) return;
    setProcessingSealId(seal.id);
    try {
      const result = await processSealImageDetailed(seal.imageUrl, {
        tolerance: 45,
        boostRed: true,
        featherEdges: true,
        autoCrop: true,
        mode: 'red-ink',
      });
      if (result.foregroundPixels > 0 && result.width > 0 && result.height > 0) {
        const aspect = result.height / result.width;
        const baseW = seal.defaultWidth || 155;
        onUpdateSeal({
          ...seal,
          imageUrl: result.dataUrl,
          isTransparent: true,
          defaultWidth: baseW,
          defaultHeight: Math.max(48, Math.min(240, Math.round(baseW * aspect))),
        });
      }
    } catch (err) {
      console.error('Quick transparentize seal failed:', err);
    } finally {
      setProcessingSealId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Banner & Actions */}
      <div className="bg-white rounded-2xl border border-gray-200 p-5 shadow-xs flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-bold text-gray-900">企业电子印章安全中枢</h1>
            <span className="text-xs px-2.5 py-0.5 rounded-full bg-red-100 text-red-700 font-bold">
              共 {seals.length} 枚印章
            </span>
          </div>
          <p className="text-xs text-gray-500 mt-1">
            提供符合国家规范的电子印章全生命周期管控、管理员上传消底色、人员权限授权及用印审计。
          </p>
        </div>

        {isAdmin ? (
          <div className="flex items-center gap-2.5 shrink-0 flex-wrap">
            <button
              onClick={() => setIsUploadModalOpen(true)}
              className="flex items-center gap-1.5 px-3.5 py-2 bg-white border border-gray-300 hover:border-red-500 hover:text-red-600 text-gray-800 rounded-xl text-xs font-bold shadow-xs transition-colors"
            >
              <Upload className="w-4 h-4 text-red-600" />
              <span>上传印章图片 (去白底)</span>
            </button>

            <button
              onClick={() => setIsGeneratorModalOpen(true)}
              className="flex items-center gap-1.5 px-4 py-2 bg-red-600 hover:bg-red-700 text-white rounded-xl text-xs font-bold shadow-xs transition-colors"
            >
              <Sparkles className="w-4 h-4" />
              <span>生成标准公章/合同章</span>
            </button>
          </div>
        ) : (
          <div className="text-xs text-gray-600 bg-gray-50 px-3 py-2 rounded-xl border border-gray-200 flex items-center gap-2">
            <Shield className="w-4 h-4 text-red-600" />
            <span>您当前拥有部分印章的签署授权，印章的新建及上传需管理员权限</span>
          </div>
        )}
      </div>

      {/* Sync Pending / Server Reconnect Banner */}
      <CloudSyncBanner
        entityLabel="印章"
        pendingCount={pendingSyncSealIds.length}
        isCloudSynced={isCloudSynced}
        isSyncingCloud={isSyncingCloud}
        onRetryCloudSync={onRetryCloudSync}
        pendingTitle={`当前有 ${pendingSyncSealIds.length} 枚印章变更尚未写入 SQLite 服务端`}
        retryButtonLabel="立即同步印章"
        syncingButtonLabel="正在同步印章..."
      />

      {/* Seals Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
        {safeSeals.map((seal) => {
          const sealAuthUserIds = Array.isArray(seal.authorizedUserIds) ? seal.authorizedUserIds : [];
          const isUserAuthorized =
            isAdmin ||
            sealAuthUserIds.includes(currentUser.id) ||
            currentUserSealIds.includes(seal.id);
          const isEditingAuth = editingAuthSealId === seal.id;
          const isPendingCloudSync = pendingSyncSealIds.includes(seal.id);

          return (
            <div
              key={seal.id}
              className={`bg-white rounded-2xl border transition-all shadow-xs overflow-hidden flex flex-col justify-between ${
                seal.status === 'suspended'
                  ? 'border-gray-200 bg-gray-50/70 opacity-75'
                  : 'border-gray-200 hover:border-gray-300 hover:shadow-md'
              }`}
            >
              <div className="p-5">
                {/* Header row: Seal Name & Status */}
                <div className="flex items-start justify-between gap-2 mb-3">
                  <div>
                    <h3 className="font-bold text-gray-900 text-sm leading-tight flex items-center gap-1.5">
                      <span>{seal.name}</span>
                    </h3>
                    <p className="text-[11px] text-gray-400 mt-0.5 truncate max-w-[200px]">
                      {seal.ownerOrg}
                    </p>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {isPendingCloudSync && (
                      <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-200">
                        待写入服务端
                      </span>
                    )}
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-bold shrink-0 ${
                        seal.status === 'active'
                          ? 'bg-green-50 text-green-700 border border-green-200'
                          : 'bg-red-50 text-red-700 border border-red-200'
                      }`}
                    >
                      {seal.status === 'active' ? '正常受控' : '已停用'}
                    </span>
                  </div>
                </div>

                {/* Seal Visual Box with simulated paper background */}
                <div className="my-4 h-40 rounded-xl border border-gray-100 bg-[#fbfbfb] flex items-center justify-center p-3 relative group overflow-hidden">
                  {/* Subtle document background texture */}
                  <div className="absolute inset-0 bg-[radial-gradient(#e5e7eb_1px,transparent_1px)] [background-size:10px_10px] opacity-40"></div>

                  {seal.imageUrl ? (
                    <img
                      src={seal.imageUrl}
                      alt={seal.name}
                      className="max-h-32 max-w-full object-contain filter drop-shadow-xs transition-transform duration-200 group-hover:scale-105"
                      style={seal.isTransparent ? undefined : { mixBlendMode: 'multiply' }}
                    />
                  ) : null}

                  {/* Anti-tamper badge */}
                  <div className="absolute bottom-2 left-2 right-2 flex items-center justify-between text-[10px] text-gray-400 font-mono bg-white/90 px-2 py-0.5 rounded backdrop-blur-xs border border-gray-100">
                    <span>备案号: {seal.securityCode}</span>
                    <span className="text-gray-500 font-bold">{seal.usageCount} 次盖章</span>
                  </div>
                </div>

                {/* Authorization Status for Current User */}
                <div className="pt-2 border-t border-gray-100 text-xs">
                  <div className="flex items-center justify-between py-1">
                    <span className="text-gray-500">我的用印权限：</span>
                    {isUserAuthorized ? (
                      <span className="text-green-600 font-bold flex items-center gap-1">
                        <Check className="w-3.5 h-3.5" /> 已获得授权
                      </span>
                    ) : (
                      <span className="text-gray-400 flex items-center gap-1">
                        <AlertTriangle className="w-3.5 h-3.5 text-amber-500" /> 未被授权
                      </span>
                    )}
                  </div>

                  <div className="flex items-center justify-between py-1">
                    <span className="text-gray-500">默认落印尺寸：</span>
                    <span className="text-gray-700 font-mono font-semibold">
                      {seal.defaultWidth}×{seal.defaultHeight}px ({pxToMm(seal.defaultWidth)}×{pxToMm(seal.defaultHeight)}mm)
                    </span>
                  </div>

                  <div className="flex items-center justify-between py-1">
                    <span className="text-gray-500">已授权员工：</span>
                    <span className="text-gray-700 font-semibold">
                      {sealAuthUserIds.length} 位用户
                    </span>
                  </div>
                </div>

                {/* Inline Authorization Editor for Admins */}
                {isEditingAuth && (
                  <div className="mt-3 p-3 bg-red-50/40 rounded-xl border border-red-100 space-y-2">
                    <p className="text-[11px] font-bold text-gray-800 flex items-center gap-1">
                      <Users className="w-3.5 h-3.5 text-red-600" />
                      修改授权人员名单：
                    </p>
                    <div className="max-h-32 overflow-y-auto space-y-1">
                      {safeUsers.map((u) => {
                        const isAuth = sealAuthUserIds.includes(u.id);
                        return (
                          <label
                            key={u.id}
                            className="flex items-center justify-between text-xs p-1 rounded hover:bg-white cursor-pointer"
                          >
                            <span className="flex items-center gap-1.5 text-gray-700">
                              <span>{u.avatar}</span>
                              <span>{u.name} ({u.department})</span>
                            </span>
                            <input
                              type="checkbox"
                              checked={isAuth}
                              onChange={() => handleToggleUserAuth(seal, u.id)}
                              className="rounded text-red-600"
                            />
                          </label>
                        );
                      })}
                    </div>
                    <button
                      onClick={() => setEditingAuthSealId(null)}
                      className="w-full py-1 bg-white border border-red-200 text-red-700 text-[11px] font-bold rounded"
                    >
                      完成授权保存
                    </button>
                  </div>
                )}
              </div>

              {/* Action Bar */}
              <div className="px-5 py-3 bg-gray-50/80 border-t border-gray-100 flex items-center justify-between gap-2 text-xs">
                {isAdmin ? (
                  <>
                    <button
                      onClick={() => setEditingAuthSealId(isEditingAuth ? null : seal.id)}
                      className="text-gray-700 hover:text-red-600 font-medium py-1 px-2 rounded hover:bg-white transition-colors"
                    >
                      {isEditingAuth ? '收起配置' : '分配授权用户'}
                    </button>

                    <div className="flex items-center gap-1.5 flex-wrap justify-end">
                      {seal.imageUrl &&
                        !seal.imageUrl.startsWith('data:image/svg+xml') &&
                        !seal.imageUrl.toLowerCase().split('?')[0].endsWith('.svg') && (
                        <button
                          type="button"
                          onClick={() => handleQuickTransparentizeSeal(seal)}
                          disabled={processingSealId === seal.id}
                          className="font-medium py-1 px-2 rounded text-red-700 bg-red-50 hover:bg-red-100 disabled:opacity-50 transition-colors"
                        >
                          {processingSealId === seal.id ? '处理中...' : '去白底/裁切'}
                        </button>
                      )}

                      <button
                        onClick={() => handleToggleStatus(seal)}
                        className={`font-medium py-1 px-2 rounded transition-colors ${
                          seal.status === 'active'
                            ? 'text-amber-700 hover:bg-amber-100'
                            : 'text-green-700 hover:bg-green-100'
                        }`}
                      >
                        {seal.status === 'active' ? '停用此章' : '恢复启用'}
                      </button>

                      {seals.length > 1 && (
                        <button
                          onClick={() => onDeleteSeal(seal.id)}
                          className="text-red-600 hover:text-red-700 py-1 px-2 rounded hover:bg-red-50"
                        >
                          删除
                        </button>
                      )}
                    </div>
                  </>
                ) : (
                  <span className="text-[11px] text-gray-400 py-1">
                    创建时间：{seal.createdAt}
                  </span>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Upload Modal */}
      <SealUploadModal
        isOpen={isUploadModalOpen}
        onClose={() => setIsUploadModalOpen(false)}
        onSaveSeal={onAddSeal}
        allUsers={users}
        currentUserId={currentUser.id}
      />

      {/* Generator Modal */}
      <SealGeneratorModal
        isOpen={isGeneratorModalOpen}
        onClose={() => setIsGeneratorModalOpen(false)}
        onSaveSeal={onAddSeal}
        allUsers={users}
        currentUserId={currentUser.id}
      />
    </div>
  );
};

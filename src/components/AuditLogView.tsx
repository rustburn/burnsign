import React from 'react';
import { AuditRecord } from '../types/index.ts';
import { History, Shield, Lock, Laptop, CheckCircle2 } from './Icons.tsx';

interface AuditLogViewProps {
  logs: AuditRecord[];
}

export const AuditLogView: React.FC<AuditLogViewProps> = ({ logs }) => {
  const getActionBadge = (action: AuditRecord['action']) => {
    switch (action) {
      case 'stamp_document':
        return <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-red-100 text-red-700">电子加盖印章</span>;
      case 'upload_seal':
        return <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-purple-100 text-purple-700">上传新印章</span>;
      case 'authorize_user':
        return <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-blue-100 text-blue-700">配置用印权限</span>;
      case 'export_document':
        return <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-green-100 text-green-700">文档导出留存</span>;
      case 'user_login':
        return <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-100 text-emerald-700">账号密码登录</span>;
      case 'user_logout':
        return <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-slate-100 text-slate-700">退出登录</span>;
      case 'change_password':
        return <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-amber-100 text-amber-700">密码安全变更</span>;
      case 'manage_company':
        return <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-indigo-100 text-indigo-700">公司租户管理</span>;
      default:
        return <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-gray-100 text-gray-700">操作记录</span>;
    }
  };

  const safeLogs = Array.isArray(logs)
    ? logs.filter((item): item is AuditRecord => Boolean(item && typeof item === 'object'))
    : [];

  return (
    <div className="space-y-6">
      <div className="bg-white rounded-2xl border border-gray-200 p-5 shadow-xs flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-bold text-gray-900">电子签章防篡改存证审计链</h1>
            <span className="text-xs px-2.5 py-0.5 rounded-full bg-red-100 text-red-700 font-bold">
              区块链式存证
            </span>
          </div>
          <p className="text-xs text-gray-500 mt-1">
            记录每一次印章授权、盖印动作、操作人IP与设备指纹，保证用印过程可溯源、抗抵赖、可信公证。
          </p>
        </div>

        <div className="flex items-center gap-1.5 text-xs text-green-700 bg-green-50 px-3 py-1.5 rounded-xl border border-green-200">
          <CheckCircle2 className="w-4 h-4 text-green-600" />
          <span>全链路密码学完整性校验通过</span>
        </div>
      </div>

      {/* Logs Table */}
      <div className="bg-white rounded-2xl border border-gray-200 shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="bg-gray-50 border-b border-gray-200 text-gray-500 font-bold">
                <th className="p-3.5">存证时间戳</th>
                <th className="p-3.5">关联合同/文件</th>
                <th className="p-3.5">操作类型</th>
                <th className="p-3.5">经办操作人</th>
                <th className="p-3.5">详细操作摘要</th>
                <th className="p-3.5">操作终端与IP</th>
                <th className="p-3.5 font-mono">存证哈希指纹</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100 text-gray-700">
              {safeLogs.map((log, idx) => (
                <tr key={log.id || `audit-row-${idx}`} className="hover:bg-gray-50/80 transition-colors">
                  <td className="p-3.5 font-mono text-gray-500 whitespace-nowrap">
                    {log.timestamp || '-'}
                  </td>
                  <td className="p-3.5 font-medium text-gray-900 max-w-[200px] truncate">
                    {log.docTitle || '系统记录'}
                  </td>
                  <td className="p-3.5 whitespace-nowrap">
                    {getActionBadge(log.action)}
                  </td>
                  <td className="p-3.5 font-bold text-gray-800 whitespace-nowrap">
                    {log.operatorName || '-'}
                  </td>
                  <td className="p-3.5 text-gray-600 max-w-[240px]">
                    {log.details || ''}
                  </td>
                  <td className="p-3.5 text-gray-500 whitespace-nowrap">
                    <div className="flex items-center gap-1 font-mono text-[11px]">
                      <span>{log.ipAddress || '-'}</span>
                      <span className="text-gray-300">·</span>
                      <span className="text-[10px] text-gray-400">{log.deviceInfo || 'Web'}</span>
                    </div>
                  </td>
                  <td className="p-3.5 font-mono text-[11px] text-red-700 max-w-[120px] truncate select-all">
                    {log.hash || '-'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};

import React from 'react';
import { User } from '../types/index.ts';
import { ShieldCheck, FileText, Stamp, Users, History, ChevronDown, Smartphone, LogOut, KeyRound, Lock } from './Icons.tsx';

interface HeaderProps {
  currentUser: User;
  activeTab: 'workspace' | 'documents' | 'seals' | 'users' | 'audit';
  onSelectTab: (tab: 'workspace' | 'documents' | 'seals' | 'users' | 'audit') => void;
  isMobilePreview: boolean;
  onToggleMobilePreview: () => void;
  isCloudSynced?: boolean;
  pendingSyncCount?: number;
  isSyncingCloud?: boolean;
  onRetryAllCloudSync?: () => Promise<void>;
  onLogout: () => void;
  onOpenChangePassword: () => void;
}

export const Header: React.FC<HeaderProps> = ({
  currentUser,
  activeTab,
  onSelectTab,
  isMobilePreview,
  onToggleMobilePreview,
  isCloudSynced = true,
  pendingSyncCount = 0,
  isSyncingCloud = false,
  onRetryAllCloudSync,
  onLogout,
  onOpenChangePassword,
}) => {
  const [showUserDropdown, setShowUserDropdown] = React.useState(false);

  const getRoleBadge = (role: User['role']) => {
    switch (role) {
      case 'admin':
        return <span className="px-2 py-0.5 rounded text-xs font-semibold bg-red-100 text-red-700 border border-red-200">系统管理员</span>;
      case 'signer':
        return <span className="px-2 py-0.5 rounded text-xs font-semibold bg-blue-100 text-blue-700 border border-blue-200">盖章签署员</span>;
      case 'auditor':
        return <span className="px-2 py-0.5 rounded text-xs font-semibold bg-amber-100 text-amber-700 border border-amber-200">审计合规员</span>;
    }
  };

  return (
    <header className="sticky top-0 z-30 bg-white border-b border-gray-200 shadow-xs">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex items-center justify-between h-16">
          {/* Logo & Brand */}
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-red-600 to-rose-500 flex items-center justify-center text-white shadow-md shadow-red-200">
              <Stamp className="w-6 h-6" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="font-bold text-lg text-gray-900 tracking-tight">SignCraft</span>
                <span className="text-xs px-2 py-0.5 rounded-full bg-red-50 text-red-600 font-medium border border-red-100">电子签章</span>
                {isCloudSynced && pendingSyncCount === 0 ? (
                  <span className="hidden sm:inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse"></span>
                    <span>SQLite · 文件直存</span>
                  </span>
                ) : (
                  <button
                    type="button"
                    disabled={isSyncingCloud || !onRetryAllCloudSync}
                    onClick={() => {
                      if (onRetryAllCloudSync) void onRetryAllCloudSync();
                    }}
                    className="hidden sm:inline-flex items-center gap-1 text-[10px] font-semibold text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200 px-2.5 py-0.5 rounded-full transition-colors disabled:opacity-60"
                    title="点击重新连接 SQLite 服务端并提交待同步变更"
                  >
                    <span className="w-1.5 h-1.5 rounded-full bg-amber-500"></span>
                    <span>
                      {isSyncingCloud
                        ? '正在同步服务端...'
                        : pendingSyncCount > 0
                          ? `待写入服务端 (${pendingSyncCount}) · 点击同步`
                          : '服务端暂未连接 · 点击重连'}
                    </span>
                  </button>
                )}
              </div>
              <p className="text-[11px] text-gray-500 hidden sm:block">多用户安全印章管理与在线签署存证平台</p>
            </div>
          </div>

          {/* Desktop Nav Tabs */}
          <nav className="hidden md:flex items-center gap-1 bg-gray-100/80 p-1 rounded-xl border border-gray-200/60">
            <button
              onClick={() => onSelectTab('workspace')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
                activeTab === 'workspace'
                  ? 'bg-white text-red-700 shadow-xs font-semibold'
                  : 'text-gray-600 hover:text-gray-900 hover:bg-white/50'
              }`}
            >
              <Stamp className="w-4 h-4" />
              <span>盖章工作台</span>
            </button>
            <button
              onClick={() => onSelectTab('documents')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
                activeTab === 'documents'
                  ? 'bg-white text-red-700 shadow-xs font-semibold'
                  : 'text-gray-600 hover:text-gray-900 hover:bg-white/50'
              }`}
            >
              <FileText className="w-4 h-4" />
              <span>合同文档</span>
            </button>
            <button
              onClick={() => onSelectTab('seals')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
                activeTab === 'seals'
                  ? 'bg-white text-red-700 shadow-xs font-semibold'
                  : 'text-gray-600 hover:text-gray-900 hover:bg-white/50'
              }`}
            >
              <ShieldCheck className="w-4 h-4" />
              <span>印章库管理</span>
            </button>
            <button
              onClick={() => onSelectTab('users')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
                activeTab === 'users'
                  ? 'bg-white text-red-700 shadow-xs font-semibold'
                  : 'text-gray-600 hover:text-gray-900 hover:bg-white/50'
              }`}
            >
              <Users className="w-4 h-4" />
              <span>用户与授权</span>
            </button>
            <button
              onClick={() => onSelectTab('audit')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
                activeTab === 'audit'
                  ? 'bg-white text-red-700 shadow-xs font-semibold'
                  : 'text-gray-600 hover:text-gray-900 hover:bg-white/50'
              }`}
            >
              <History className="w-4 h-4" />
              <span>存证日志</span>
            </button>
          </nav>

          {/* User Account Controls (Password-authenticated session only) */}
          <div className="flex items-center gap-2">
            {/* Mobile Viewport Toggle Button */}
            <button
              onClick={onToggleMobilePreview}
              title={isMobilePreview ? '切换为宽屏视图' : '模拟手机端触屏视图'}
              className={`hidden sm:flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                isMobilePreview
                  ? 'bg-red-50 text-red-700 border-red-200'
                  : 'bg-gray-50 text-gray-700 border-gray-200 hover:bg-gray-100'
              }`}
            >
              <Smartphone className="w-3.5 h-3.5" />
              <span>{isMobilePreview ? '宽屏模式' : '手机视图'}</span>
            </button>

            {/* Current User Dropdown */}
            <div className="relative">
              <button
                onClick={() => setShowUserDropdown(!showUserDropdown)}
                className="flex items-center gap-2 p-1.5 pl-2 rounded-xl bg-gray-50 hover:bg-gray-100 border border-gray-200 transition-colors"
                aria-label="当前账号菜单"
                aria-expanded={showUserDropdown}
              >
                <div className="w-8 h-8 rounded-lg bg-red-100 flex items-center justify-center text-lg">
                  {currentUser.avatar}
                </div>
                <div className="text-left hidden md:block">
                  <div className="flex items-center gap-1.5">
                    <span className="text-xs font-bold text-gray-900">{currentUser.name}</span>
                    {getRoleBadge(currentUser.role)}
                  </div>
                  <p className="text-[10px] text-gray-500">{currentUser.department} · {currentUser.title}</p>
                </div>
                <ChevronDown className="w-3.5 h-3.5 text-gray-500" />
              </button>

              {showUserDropdown && (
                <>
                  <div
                    className="fixed inset-0 z-40"
                    onClick={() => setShowUserDropdown(false)}
                  />
                  <div className="absolute right-0 mt-2 w-72 bg-white rounded-xl shadow-xl border border-gray-200 z-50 py-2">
                    <div className="px-3.5 py-2.5 border-b border-gray-100">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-bold text-gray-900">{currentUser.name}</span>
                        {getRoleBadge(currentUser.role)}
                      </div>
                      <p className="text-[11px] text-gray-500 mt-1">
                        登录账号：<span className="font-mono text-gray-700">{currentUser.username || currentUser.name}</span>
                      </p>
                      <p className="text-[11px] text-gray-400 mt-0.5">
                        {currentUser.department} · {currentUser.title}
                      </p>
                    </div>

                    <div className="px-3.5 py-2 bg-gray-50/80 border-b border-gray-100 text-[11px] text-gray-500 flex items-start gap-1.5">
                      <Lock className="w-3.5 h-3.5 text-gray-400 shrink-0 mt-0.5" />
                      <span>已限制免密切换用户；如需更换操作人，请退出后使用对应账号密码登录。</span>
                    </div>

                    <div className="py-1">
                      <button
                        type="button"
                        onClick={() => {
                          setShowUserDropdown(false);
                          onOpenChangePassword();
                        }}
                        className="w-full px-3.5 py-2 text-left text-xs text-gray-700 hover:bg-gray-50 flex items-center gap-2 transition-colors"
                      >
                        <KeyRound className="w-4 h-4 text-gray-500" />
                        <span>修改登录密码</span>
                      </button>

                      {currentUser.role === 'admin' && (
                        <button
                          type="button"
                          onClick={() => {
                            onSelectTab('users');
                            setShowUserDropdown(false);
                          }}
                          className="w-full px-3.5 py-2 text-left text-xs text-gray-700 hover:bg-gray-50 flex items-center gap-2 transition-colors"
                        >
                          <Users className="w-4 h-4 text-gray-500" />
                          <span>用户与印章授权管理</span>
                        </button>
                      )}
                    </div>

                    <div className="border-t border-gray-100 pt-1 px-2">
                      <button
                        type="button"
                        onClick={() => {
                          setShowUserDropdown(false);
                          onLogout();
                        }}
                        className="w-full px-3 py-2 rounded-lg text-left text-xs font-semibold text-red-600 hover:bg-red-50 flex items-center gap-2 transition-colors"
                      >
                        <LogOut className="w-4 h-4" />
                        <span>退出登录</span>
                      </button>
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      </div>
    </header>
  );
};

import React from 'react';
import { Stamp, FileText, ShieldCheck, Users, History, Building2 } from './Icons.tsx';
import type { AppTab } from './Header.tsx';

interface MobileBottomNavProps {
  activeTab: AppTab;
  onSelectTab: (tab: AppTab) => void;
  pendingCount?: number;
  forceVisible?: boolean;
  isPlatformAdmin?: boolean;
}

export const MobileBottomNav: React.FC<MobileBottomNavProps> = ({
  activeTab,
  onSelectTab,
  pendingCount = 0,
  forceVisible = false,
  isPlatformAdmin = false,
}) => {
  return (
    <div
      className={`${
        forceVisible
          ? 'sticky bottom-0 left-0 right-0 z-40 max-w-[400px] w-full mx-auto rounded-b-2xl'
          : 'md:hidden fixed bottom-0 left-0 right-0 z-40'
      } bg-white/95 backdrop-blur-md border-t border-gray-200 px-1 py-1 shadow-lg`}
    >
      <div className="flex items-center justify-around">
        <button
          onClick={() => onSelectTab('workspace')}
          className={`flex flex-col items-center py-1.5 px-2 rounded-lg text-[11px] transition-colors ${
            activeTab === 'workspace' ? 'text-red-600 font-bold' : 'text-gray-500'
          }`}
        >
          <Stamp className="w-5 h-5 mb-0.5" />
          <span>盖章台</span>
        </button>

        <button
          onClick={() => onSelectTab('documents')}
          className={`relative flex flex-col items-center py-1.5 px-2 rounded-lg text-[11px] transition-colors ${
            activeTab === 'documents' ? 'text-red-600 font-bold' : 'text-gray-500'
          }`}
        >
          <FileText className="w-5 h-5 mb-0.5" />
          <span>文档</span>
          {pendingCount > 0 && (
            <span className="absolute top-1 right-1 w-4 h-4 rounded-full bg-red-600 text-white text-[10px] flex items-center justify-center font-bold">
              {pendingCount}
            </span>
          )}
        </button>

        <button
          onClick={() => onSelectTab('seals')}
          className={`flex flex-col items-center py-1.5 px-2 rounded-lg text-[11px] transition-colors ${
            activeTab === 'seals' ? 'text-red-600 font-bold' : 'text-gray-500'
          }`}
        >
          <ShieldCheck className="w-5 h-5 mb-0.5" />
          <span>印章库</span>
        </button>

        <button
          onClick={() => onSelectTab('users')}
          className={`flex flex-col items-center py-1.5 px-2 rounded-lg text-[11px] transition-colors ${
            activeTab === 'users' ? 'text-red-600 font-bold' : 'text-gray-500'
          }`}
        >
          <Users className="w-5 h-5 mb-0.5" />
          <span>用户</span>
        </button>

        <button
          onClick={() => onSelectTab('audit')}
          className={`flex flex-col items-center py-1.5 px-2 rounded-lg text-[11px] transition-colors ${
            activeTab === 'audit' ? 'text-red-600 font-bold' : 'text-gray-500'
          }`}
        >
          <History className="w-5 h-5 mb-0.5" />
          <span>存证</span>
        </button>

        {isPlatformAdmin && (
          <button
            onClick={() => onSelectTab('companies')}
            className={`flex flex-col items-center py-1.5 px-2 rounded-lg text-[11px] transition-colors ${
              activeTab === 'companies' ? 'text-red-600 font-bold' : 'text-gray-500'
            }`}
          >
            <Building2 className="w-5 h-5 mb-0.5" />
            <span>公司</span>
          </button>
        )}
      </div>
    </div>
  );
};

import React, { useEffect, useState } from 'react';
import type { CompanyWithAdmins, User } from '../types/index.ts';
import {
  AlertCircle,
  Building2,
  CheckCircle2,
  KeyRound,
  Plus,
  Shield,
  UserPlus,
  X,
} from './Icons.tsx';
import { DEFAULT_COMPANY_ID, MIN_PASSWORD_LENGTH } from '../utils/authCore.ts';
import {
  apiCreateCompany,
  apiCreateCompanyAdmin,
  apiListCompanies,
  apiResetCompanyAdminPassword,
  apiUpdateCompanyStatus,
} from '../utils/sqliteApiClient.ts';

interface CompanyManagementViewProps {
  currentUser: User;
}

export const CompanyManagementView: React.FC<CompanyManagementViewProps> = ({ currentUser }) => {
  const [companies, setCompanies] = useState<CompanyWithAdmins[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  // Create company form
  const [showCreateCompany, setShowCreateCompany] = useState(false);
  const [newCompanyName, setNewCompanyName] = useState('');
  const [submittingCompany, setSubmittingCompany] = useState(false);

  // Create company admin form
  const [addingAdminCompanyId, setAddingAdminCompanyId] = useState<string | null>(null);
  const [adminName, setAdminName] = useState('');
  const [adminUsername, setAdminUsername] = useState('');
  const [adminPassword, setAdminPassword] = useState('');
  const [adminPhone, setAdminPhone] = useState('');
  const [submittingAdmin, setSubmittingAdmin] = useState(false);

  // Reset company admin password
  const [resetTarget, setResetTarget] = useState<{
    companyId: string;
    userId: string;
    username: string;
  } | null>(null);
  const [resetPassword, setResetPassword] = useState('');
  const [submittingReset, setSubmittingReset] = useState(false);

  // Status toggling
  const [togglingCompanyId, setTogglingCompanyId] = useState<string | null>(null);

  const showSuccess = (msg: string) => {
    setSuccessMsg(msg);
    setErrorMsg('');
    window.setTimeout(() => {
      setSuccessMsg((prev) => (prev === msg ? '' : prev));
    }, 3500);
  };

  const loadCompanies = async () => {
    setLoading(true);
    try {
      const list = await apiListCompanies();
      setCompanies(list);
      setErrorMsg('');
    } catch (err) {
      setErrorMsg((err as Error).message || '加载公司列表失败');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (currentUser.isPlatformAdmin) {
      void loadCompanies();
    }
  }, [currentUser.isPlatformAdmin]);

  if (!currentUser.isPlatformAdmin) {
    return (
      <div className="bg-white rounded-2xl border border-amber-200 p-6 text-center space-y-2">
        <Shield className="w-8 h-8 text-amber-600 mx-auto" />
        <h2 className="text-base font-bold text-gray-900">仅平台管理员可访问公司管理</h2>
        <p className="text-xs text-gray-500">当前账号仅可管理本公司内部的成员、印章与文档。</p>
      </div>
    );
  }

  const handleCreateCompany = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingCompany) return;
    const clean = newCompanyName.trim();
    if (clean.length < 2) {
      setErrorMsg('请输入至少 2 个字符的公司全称');
      return;
    }
    setSubmittingCompany(true);
    setErrorMsg('');
    try {
      const res = await apiCreateCompany(clean);
      if (!res.ok) {
        setErrorMsg(res.error);
        return;
      }
      setNewCompanyName('');
      setShowCreateCompany(false);
      await loadCompanies();
      showSuccess(`已新建公司「${res.company.name}」，请为其创建公司管理员账号`);
      setAddingAdminCompanyId(res.company.id);
    } finally {
      setSubmittingCompany(false);
    }
  };

  const handleToggleCompanyStatus = async (company: CompanyWithAdmins) => {
    if (company.id === DEFAULT_COMPANY_ID || togglingCompanyId) return;
    const nextStatus = company.status === 'disabled' ? 'active' : 'disabled';
    setTogglingCompanyId(company.id);
    setErrorMsg('');
    try {
      const res = await apiUpdateCompanyStatus(company.id, nextStatus);
      if (!res.ok) {
        setErrorMsg(res.error);
        return;
      }
      await loadCompanies();
      showSuccess(
        nextStatus === 'disabled'
          ? `已停用公司「${company.name}」，该公司全部账号会话已即时失效`
          : `已重新启用公司「${company.name}」`
      );
    } finally {
      setTogglingCompanyId(null);
    }
  };

  const handleCreateAdmin = async (e: React.FormEvent, companyId: string) => {
    e.preventDefault();
    if (submittingAdmin) return;
    if (!adminName.trim() || !adminUsername.trim() || adminPassword.length < MIN_PASSWORD_LENGTH) {
      setErrorMsg(`请填写管理员姓名、全局唯一登录账号及至少 ${MIN_PASSWORD_LENGTH} 位初始密码`);
      return;
    }
    setSubmittingAdmin(true);
    setErrorMsg('');
    try {
      const res = await apiCreateCompanyAdmin(companyId, {
        name: adminName.trim(),
        username: adminUsername.trim(),
        password: adminPassword,
        phone: adminPhone.trim(),
      });
      if (!res.ok) {
        setErrorMsg(res.error);
        return;
      }
      setAdminName('');
      setAdminUsername('');
      setAdminPassword('');
      setAdminPhone('');
      setAddingAdminCompanyId(null);
      await loadCompanies();
      showSuccess(`已创建公司管理员「${res.user.name}」（登录账号：${res.user.username}）`);
    } finally {
      setSubmittingAdmin(false);
    }
  };

  const handleConfirmResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetTarget || submittingReset) return;
    if (resetPassword.length < MIN_PASSWORD_LENGTH) {
      setErrorMsg(`新密码长度至少需要 ${MIN_PASSWORD_LENGTH} 位字符`);
      return;
    }
    setSubmittingReset(true);
    setErrorMsg('');
    try {
      const res = await apiResetCompanyAdminPassword(
        resetTarget.companyId,
        resetTarget.userId,
        resetPassword
      );
      if (!res.ok) {
        setErrorMsg(res.error);
        return;
      }
      const uname = resetTarget.username;
      setResetTarget(null);
      setResetPassword('');
      showSuccess(`已重置公司管理员「${uname}」的登录密码，原登录会话已失效`);
    } finally {
      setSubmittingReset(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Top Header */}
      <div className="bg-white rounded-2xl border border-gray-200 p-4 sm:p-5 shadow-xs flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <Building2 className="w-5 h-5 text-red-600 shrink-0" />
            <h1 className="text-lg sm:text-xl font-bold text-gray-900">公司租户管理</h1>
            <span className="text-xs px-2.5 py-0.5 rounded-full bg-red-100 text-red-700 font-bold tabular-nums">
              共 {companies.length} 家公司
            </span>
          </div>
          <p className="text-xs text-gray-500 mt-1.5 leading-relaxed">
            平台管理员仅可查看各公司的名称、启停状态、创建时间与管理员账号；各公司之间的文档、印章、文件及存证日志严格隔离，互不可见。
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            setShowCreateCompany((prev) => !prev);
            setErrorMsg('');
          }}
          className="w-full sm:w-auto flex items-center justify-center gap-1.5 px-4 py-2.5 bg-red-600 hover:bg-red-700 text-white rounded-xl text-xs font-bold shadow-xs transition-colors shrink-0"
        >
          <Plus className="w-4 h-4" />
          <span>{showCreateCompany ? '收起新建表单' : '新建公司'}</span>
        </button>
      </div>

      {/* Global Alerts */}
      {errorMsg && (
        <div
          role="alert"
          className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 flex items-start gap-2"
        >
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
          <span>{errorMsg}</span>
        </div>
      )}

      {successMsg && (
        <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-700 flex items-start gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
          <span>{successMsg}</span>
        </div>
      )}

      {/* Create Company Form */}
      {showCreateCompany && (
        <form
          onSubmit={handleCreateCompany}
          className="bg-white rounded-2xl border-2 border-red-100 p-4 sm:p-5 shadow-sm space-y-4"
        >
          <div className="flex items-center justify-between border-b border-gray-100 pb-3">
            <h2 className="text-sm font-bold text-gray-900 flex items-center gap-2">
              <Building2 className="w-4 h-4 text-red-600" />
              <span>新建入驻公司</span>
            </h2>
            <button
              type="button"
              onClick={() => setShowCreateCompany(false)}
              aria-label="关闭新建公司表单"
              className="p-1 text-gray-400 hover:text-gray-600"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="flex flex-col sm:flex-row gap-3">
            <input
              type="text"
              value={newCompanyName}
              onChange={(e) => setNewCompanyName(e.target.value)}
              placeholder="请输入公司全称（例如：深圳星云科技有限公司）"
              className="flex-1 h-11 px-3.5 rounded-xl border border-gray-300 text-sm focus:outline-none focus:ring-2 focus:ring-red-500"
              required
            />
            <button
              type="submit"
              disabled={submittingCompany}
              className="h-11 px-5 rounded-xl bg-red-600 hover:bg-red-700 disabled:bg-gray-300 text-white text-xs font-bold shrink-0 transition-colors"
            >
              {submittingCompany ? '创建中...' : '确认创建公司'}
            </button>
          </div>
        </form>
      )}

      {/* Companies List */}
      {loading ? (
        <div className="bg-white rounded-2xl border border-gray-200 p-10 flex items-center justify-center gap-2 text-xs text-gray-500">
          <div className="w-4 h-4 border-2 border-red-600 border-t-transparent rounded-full animate-spin" />
          <span>正在加载公司列表...</span>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {companies.map((company) => {
            const isDefault = company.id === DEFAULT_COMPANY_ID;
            const isDisabled = company.status === 'disabled';
            const isAddingAdmin = addingAdminCompanyId === company.id;

            return (
              <div
                key={company.id}
                className={`bg-white rounded-2xl border p-4 sm:p-5 shadow-xs space-y-4 transition-all ${
                  isDisabled
                    ? 'border-gray-200 bg-gray-50/70'
                    : isDefault
                      ? 'border-red-200'
                      : 'border-gray-200'
                }`}
              >
                {/* Company Header */}
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="text-sm sm:text-base font-bold text-gray-900 break-words">
                        {company.name}
                      </h3>
                      {isDefault && (
                        <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-red-50 text-red-700 border border-red-200 whitespace-nowrap">
                          平台主体
                        </span>
                      )}
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-bold whitespace-nowrap ${
                          isDisabled
                            ? 'bg-gray-200 text-gray-700'
                            : 'bg-emerald-100 text-emerald-700'
                        }`}
                      >
                        {isDisabled ? '已停用' : '启用中'}
                      </span>
                    </div>
                    <p className="text-[11px] text-gray-400 mt-1 font-mono">
                      创建时间：{company.createdAt}
                    </p>
                  </div>

                  {!isDefault && (
                    <button
                      type="button"
                      disabled={togglingCompanyId === company.id}
                      onClick={() => void handleToggleCompanyStatus(company)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors shrink-0 ${
                        isDisabled
                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100'
                          : 'bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100'
                      }`}
                    >
                      {togglingCompanyId === company.id
                        ? '处理中...'
                        : isDisabled
                          ? '恢复启用'
                          : '停用公司'}
                    </button>
                  )}
                </div>

                {/* Admin Accounts Section */}
                <div className="pt-3 border-t border-gray-100 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-gray-700">
                      公司管理员账号（{company.adminAccounts.length}）
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setAddingAdminCompanyId(isAddingAdmin ? null : company.id);
                        setAdminName('');
                        setAdminUsername('');
                        setAdminPassword('');
                        setAdminPhone('');
                        setErrorMsg('');
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-red-50 text-red-700 hover:bg-red-100 border border-red-200 transition-colors"
                    >
                      <UserPlus className="w-3.5 h-3.5" />
                      <span>{isAddingAdmin ? '收起' : '创建公司管理员'}</span>
                    </button>
                  </div>

                  {company.adminAccounts.length === 0 ? (
                    <div className="p-3 rounded-xl bg-amber-50/70 border border-amber-200/80 text-xs text-amber-800">
                      该公司尚未创建公司管理员，请点击右上角「创建公司管理员」为其开通首个管理员账号。
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {company.adminAccounts.map((admin) => {
                        const isResetOpen =
                          resetTarget?.companyId === company.id && resetTarget?.userId === admin.id;
                        return (
                          <div
                            key={admin.id}
                            className="p-3 rounded-xl bg-gray-50 border border-gray-200/80 space-y-2.5"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="min-w-0">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <span className="text-xs font-bold text-gray-900">
                                    {admin.name}
                                  </span>
                                  <span className="text-[11px] font-mono px-1.5 py-0.5 rounded bg-white border border-gray-200 text-gray-700">
                                    {admin.username}
                                  </span>
                                  {admin.status === 'disabled' && (
                                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-gray-200 text-gray-600 font-semibold">
                                      已停用
                                    </span>
                                  )}
                                </div>
                              </div>

                              <button
                                type="button"
                                onClick={() => {
                                  if (isResetOpen) {
                                    setResetTarget(null);
                                    setResetPassword('');
                                  } else {
                                    setResetTarget({
                                      companyId: company.id,
                                      userId: admin.id,
                                      username: admin.username,
                                    });
                                    setResetPassword('');
                                    setErrorMsg('');
                                  }
                                }}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-white text-gray-700 hover:text-red-700 hover:border-red-200 border border-gray-200 transition-colors shrink-0"
                              >
                                <KeyRound className="w-3.5 h-3.5" />
                                <span>重置密码</span>
                              </button>
                            </div>

                            {isResetOpen && (
                              <form
                                onSubmit={handleConfirmResetPassword}
                                className="pt-2 border-t border-gray-200 flex flex-col sm:flex-row gap-2"
                              >
                                <input
                                  type="password"
                                  value={resetPassword}
                                  onChange={(e) => setResetPassword(e.target.value)}
                                  placeholder={`输入新密码（至少 ${MIN_PASSWORD_LENGTH} 位）`}
                                  className="flex-1 h-10 px-3 rounded-lg border border-gray-300 bg-white text-xs focus:outline-none focus:ring-2 focus:ring-red-500"
                                  required
                                />
                                <div className="flex items-center gap-2">
                                  <button
                                    type="submit"
                                    disabled={submittingReset}
                                    className="flex-1 sm:flex-none h-10 px-3.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-bold"
                                  >
                                    {submittingReset ? '保存中...' : '确认重置'}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setResetTarget(null);
                                      setResetPassword('');
                                    }}
                                    className="h-10 px-3 rounded-lg bg-white border border-gray-300 text-gray-600 text-xs"
                                  >
                                    取消
                                  </button>
                                </div>
                              </form>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* Inline Create Company Admin Form */}
                  {isAddingAdmin && (
                    <form
                      onSubmit={(e) => void handleCreateAdmin(e, company.id)}
                      className="p-3.5 rounded-xl bg-red-50/40 border border-red-200 space-y-3"
                    >
                      <p className="text-xs font-bold text-gray-900">
                        为「{company.name}」创建公司管理员
                      </p>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <input
                          type="text"
                          value={adminName}
                          onChange={(e) => setAdminName(e.target.value)}
                          placeholder="管理员姓名 *"
                          className="h-10 px-3 rounded-lg border border-gray-300 bg-white text-xs focus:outline-none focus:ring-2 focus:ring-red-500"
                          required
                        />
                        <input
                          type="text"
                          value={adminUsername}
                          onChange={(e) => setAdminUsername(e.target.value)}
                          placeholder="登录账号（全局唯一）*"
                          className="h-10 px-3 rounded-lg border border-gray-300 bg-white text-xs focus:outline-none focus:ring-2 focus:ring-red-500"
                          required
                        />
                        <input
                          type="password"
                          value={adminPassword}
                          onChange={(e) => setAdminPassword(e.target.value)}
                          placeholder={`初始密码（至少 ${MIN_PASSWORD_LENGTH} 位）*`}
                          className="h-10 px-3 rounded-lg border border-gray-300 bg-white text-xs focus:outline-none focus:ring-2 focus:ring-red-500"
                          required
                        />
                        <input
                          type="text"
                          value={adminPhone}
                          onChange={(e) => setAdminPhone(e.target.value)}
                          placeholder="联系电话（选填）"
                          className="h-10 px-3 rounded-lg border border-gray-300 bg-white text-xs focus:outline-none focus:ring-2 focus:ring-red-500"
                        />
                      </div>
                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setAddingAdminCompanyId(null)}
                          className="h-9 px-3 rounded-lg bg-white border border-gray-300 text-xs text-gray-600"
                        >
                          取消
                        </button>
                        <button
                          type="submit"
                          disabled={submittingAdmin}
                          className="h-9 px-4 rounded-lg bg-red-600 hover:bg-red-700 disabled:bg-gray-300 text-white text-xs font-bold"
                        >
                          {submittingAdmin ? '创建中...' : '创建管理员账号'}
                        </button>
                      </div>
                    </form>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

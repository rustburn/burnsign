import React, { useState } from 'react';
import { User, UserRole, Seal } from '../types/index.ts';
import {
  UserPlus,
  Shield,
  Check,
  Trash2,
  Edit2,
  X,
  AlertCircle,
  KeyRound,
  Lock,
} from './Icons.tsx';
import {
  hashPassword,
  MIN_PASSWORD_LENGTH,
  validateNewUserCredentials,
} from '../utils/authCore.ts';
import { CloudSyncBanner } from './CloudSyncBanner.tsx';

interface UserManagementModalProps {
  isOpen: boolean;
  onClose?: () => void;
  users: User[];
  seals: Seal[];
  currentUser: User;
  onAddUser: (
    user: Omit<User, 'id' | 'createdAt'> & { password?: string }
  ) => Promise<{ ok: true } | { ok: false; error: string }>;
  onUpdateUserPermissions: (userId: string, sealIds: string[]) => void;
  onDeleteUser: (userId: string) => void;
  onResetUserPassword: (userId: string, newPassword: string) => void;
  onToggleUserStatus: (userId: string) => void;
  isCloudSynced?: boolean;
  pendingSyncUserIds?: string[];
  onRetryCloudSync?: () => Promise<void>;
  isSyncingCloud?: boolean;
}

const AVATAR_OPTIONS = ['👨‍💼', '👩‍💼', '👨‍⚖️', '👩‍⚖️', '🧑‍💻', '👩‍💻', '🧐', '🧑‍💼', '👷‍♂️'];

export const UserManagementModal: React.FC<UserManagementModalProps> = ({
  users,
  seals,
  currentUser,
  onAddUser,
  onUpdateUserPermissions,
  onDeleteUser,
  onResetUserPassword,
  onToggleUserStatus,
  isCloudSynced = true,
  pendingSyncUserIds = [],
  onRetryCloudSync,
  isSyncingCloud = false,
}) => {
  const [showAddForm, setShowAddForm] = useState(false);
  const [editingUserId, setEditingUserId] = useState<string | null>(null);
  const [resetPwdUserId, setResetPwdUserId] = useState<string | null>(null);
  const [resetPwdValue, setResetPwdValue] = useState('');
  const [resetPwdError, setResetPwdError] = useState('');
  const [resetPwdSuccessId, setResetPwdSuccessId] = useState<string | null>(null);

  // New user form state
  const [name, setName] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<UserRole>('signer');
  const [title, setTitle] = useState('');
  const [department, setDepartment] = useState('业务运营部');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [avatar, setAvatar] = useState('🧑‍💼');
  const [selectedSealIds, setSelectedSealIds] = useState<string[]>([]);
  const [formError, setFormError] = useState('');

  const isAdmin = currentUser.role === 'admin';

  const handleToggleSeal = (sealId: string) => {
    if (selectedSealIds.includes(sealId)) {
      setSelectedSealIds(selectedSealIds.filter((id) => id !== sealId));
    } else {
      setSelectedSealIds([...selectedSealIds, sealId]);
    }
  };

  const [isCreatingUser, setIsCreatingUser] = useState(false);

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isCreatingUser) return;
    const validation = validateNewUserCredentials({
      name,
      username,
      password,
      existingUsers: users,
    });
    if (!validation.valid) {
      setFormError(validation.error);
      return;
    }

    setIsCreatingUser(true);
    setFormError('');
    try {
      const result = await onAddUser({
        name: name.trim(),
        username: validation.cleanUsername,
        password,
        passwordHash: hashPassword(password),
        status: 'active',
        role,
        title: title.trim() || (role === 'admin' ? '公司管理员' : '签署经办人'),
        department: department.trim() || '业务部',
        email: email.trim() || `${validation.cleanUsername.toLowerCase()}@company.com`,
        phone: phone.trim() || '138-0000-0000',
        avatar,
        authorizedSealIds: selectedSealIds,
      });

      if (!result.ok) {
        setFormError(result.error);
        return;
      }

      // Reset form
      setName('');
      setUsername('');
      setPassword('');
      setTitle('');
      setEmail('');
      setPhone('');
      setSelectedSealIds([]);
      setShowAddForm(false);
      setFormError('');
    } finally {
      setIsCreatingUser(false);
    }
  };

  const handleConfirmResetPassword = (userId: string) => {
    if (!resetPwdValue || resetPwdValue.length < MIN_PASSWORD_LENGTH) {
      setResetPwdError(`新密码长度至少需要 ${MIN_PASSWORD_LENGTH} 位字符`);
      return;
    }
    onResetUserPassword(userId, resetPwdValue);
    setResetPwdError('');
    setResetPwdValue('');
    setResetPwdUserId(null);
    setResetPwdSuccessId(userId);
    window.setTimeout(() => {
      setResetPwdSuccessId((prev) => (prev === userId ? null : prev));
    }, 2500);
  };

  return (
    <div className="space-y-6">
      {/* Top Banner & Action */}
      <div className="bg-white rounded-2xl border border-gray-200 p-5 shadow-xs flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-bold text-gray-900">用户账号与印章授权管理</h1>
            <span className="text-xs px-2.5 py-0.5 rounded-full bg-red-100 text-red-700 font-bold tabular-nums">
              共 {users.length} 位系统用户
            </span>
          </div>
          <p className="text-xs text-gray-500 mt-1">
            管理员可新增账号并设置初始密码、分配印章使用权限及重置密码；平台已限制免密切换用户，更换操作人须退出后通过账号密码登录。
          </p>
        </div>

        {isAdmin ? (
          <button
            type="button"
            onClick={() => setShowAddForm(!showAddForm)}
            className="flex items-center gap-1.5 px-4 py-2 bg-red-600 hover:bg-red-700 text-white rounded-xl text-xs font-bold shadow-xs transition-colors shrink-0"
          >
            <UserPlus className="w-4 h-4" />
            <span>{showAddForm ? '收起表单' : '新增盖章用户'}</span>
          </button>
        ) : (
          <div className="text-xs text-amber-700 bg-amber-50 px-3 py-1.5 rounded-lg border border-amber-200 flex items-center gap-1.5">
            <Shield className="w-4 h-4 text-amber-600" />
            <span>当前为普通用户视图（仅系统管理员可新增用户与授权）</span>
          </div>
        )}
      </div>

      {/* Add User Form Drawer */}
      {showAddForm && isAdmin && (
        <form onSubmit={handleCreateUser} className="bg-white rounded-2xl border-2 border-red-100 p-6 shadow-sm space-y-4">
          <div className="flex items-center justify-between border-b pb-3">
            <h2 className="text-sm font-bold text-gray-900 flex items-center gap-2">
              <UserPlus className="w-4 h-4 text-red-600" />
              <span>录入新用户账号、密码并指派可用印章</span>
            </h2>
            <button
              type="button"
              onClick={() => setShowAddForm(false)}
              aria-label="关闭新增用户表单"
              className="text-gray-400 hover:text-gray-600"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {formError && (
            <div role="alert" className="p-2.5 bg-red-50 text-red-700 rounded-lg text-xs flex items-center gap-1.5">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{formError}</span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label htmlFor="new-user-name" className="block text-xs font-bold text-gray-700 mb-1">
                真实姓名 *
              </label>
              <input
                id="new-user-name"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="例如：周敏"
                className="w-full px-3 py-2 border rounded-lg text-xs focus:ring-2 focus:ring-red-500"
                required
              />
            </div>

            <div>
              <label htmlFor="new-user-username" className="block text-xs font-bold text-gray-700 mb-1">
                登录账号 *
              </label>
              <input
                id="new-user-username"
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="例如：zhoumin 或 周敏"
                className="w-full px-3 py-2 border rounded-lg text-xs focus:ring-2 focus:ring-red-500"
                required
              />
            </div>

            <div>
              <label htmlFor="new-user-password" className="block text-xs font-bold text-gray-700 mb-1">
                初始登录密码 *（至少 {MIN_PASSWORD_LENGTH} 位）
              </label>
              <input
                id="new-user-password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="设置该用户的登录密码"
                className="w-full px-3 py-2 border rounded-lg text-xs focus:ring-2 focus:ring-red-500"
                required
              />
            </div>

            <div>
              <label htmlFor="new-user-role" className="block text-xs font-bold text-gray-700 mb-1">
                系统角色 *
              </label>
              <select
                id="new-user-role"
                value={role}
                onChange={(e) => setRole(e.target.value as UserRole)}
                className="w-full px-3 py-2 border rounded-lg text-xs focus:ring-2 focus:ring-red-500"
              >
                <option value="signer">盖章签署员 (可使用本公司授权印章盖章)</option>
                <option value="admin">公司管理员 (全权管理本公司印章库与全部用户)</option>
                <option value="auditor">审计员 (只读查看本公司存证防伪日志)</option>
              </select>
            </div>

            <div>
              <label htmlFor="new-user-dept" className="block text-xs font-bold text-gray-700 mb-1">
                所属部门
              </label>
              <input
                id="new-user-dept"
                type="text"
                value={department}
                onChange={(e) => setDepartment(e.target.value)}
                placeholder="例如：大客户业务部"
                className="w-full px-3 py-2 border rounded-lg text-xs focus:ring-2 focus:ring-red-500"
              />
            </div>

            <div>
              <label htmlFor="new-user-title" className="block text-xs font-bold text-gray-700 mb-1">
                职务头衔
              </label>
              <input
                id="new-user-title"
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="例如：商务经理"
                className="w-full px-3 py-2 border rounded-lg text-xs focus:ring-2 focus:ring-red-500"
              />
            </div>

            <div>
              <label htmlFor="new-user-phone" className="block text-xs font-bold text-gray-700 mb-1">
                联系电话
              </label>
              <input
                id="new-user-phone"
                type="text"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="138 **** ****"
                className="w-full px-3 py-2 border rounded-lg text-xs focus:ring-2 focus:ring-red-500"
              />
            </div>

            <div className="sm:col-span-2">
              <label htmlFor="new-user-email" className="block text-xs font-bold text-gray-700 mb-1">
                工作邮箱
              </label>
              <input
                id="new-user-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@company.com"
                className="w-full px-3 py-2 border rounded-lg text-xs focus:ring-2 focus:ring-red-500"
              />
            </div>
          </div>

          {/* Avatar picker */}
          <div>
            <label className="block text-xs font-bold text-gray-700 mb-1">选择用户头像</label>
            <div className="flex items-center gap-2 flex-wrap">
              {AVATAR_OPTIONS.map((av) => (
                <button
                  type="button"
                  key={av}
                  onClick={() => setAvatar(av)}
                  className={`w-9 h-9 rounded-xl flex items-center justify-center text-lg border transition-all ${
                    avatar === av ? 'border-red-600 bg-red-50 scale-110 shadow-xs' : 'border-gray-200 hover:bg-gray-50'
                  }`}
                >
                  {av}
                </button>
              ))}
            </div>
          </div>

          {/* Assign Seals */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <label className="block text-xs font-bold text-gray-700">
                指派可使用的印章（该用户登录后仅可见已勾选印章）：
              </label>
              <span className="text-[11px] text-gray-500">已授权 {selectedSealIds.length} 枚印章</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2">
              {seals.map((seal) => {
                const isChecked = selectedSealIds.includes(seal.id);
                return (
                  <button
                    type="button"
                    key={seal.id}
                    onClick={() => handleToggleSeal(seal.id)}
                    className={`flex items-center justify-between p-2.5 rounded-xl border text-left text-xs transition-colors ${
                      isChecked
                        ? 'border-red-300 bg-red-50/70 text-red-900 font-medium'
                        : 'border-gray-200 hover:bg-gray-50 text-gray-700'
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <div className="w-8 h-8 rounded-lg bg-white border border-gray-200 flex items-center justify-center p-1 overflow-hidden shrink-0">
                        {seal.imageUrl ? (
                          <img src={seal.imageUrl} alt={seal.name} className="max-w-full max-h-full object-contain" />
                        ) : null}
                      </div>
                      <div className="truncate">
                        <p className="truncate font-semibold text-gray-900">{seal.name}</p>
                        <p className="text-[10px] text-gray-400 font-mono">{seal.securityCode}</p>
                      </div>
                    </div>
                    <div
                      className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 ${
                        isChecked ? 'bg-red-600 border-red-600 text-white' : 'border-gray-300'
                      }`}
                    >
                      {isChecked && <Check className="w-3 h-3 stroke-[3]" />}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t">
            <button
              type="button"
              onClick={() => setShowAddForm(false)}
              className="px-4 py-2 text-xs text-gray-600 hover:bg-gray-100 rounded-lg"
            >
              取消
            </button>
            <button
              type="submit"
              className="px-5 py-2 text-xs font-bold text-white bg-red-600 hover:bg-red-700 rounded-lg shadow-sm"
            >
              保存并创建账号
            </button>
          </div>
        </form>
      )}

      {/* Sync Pending / Server Reconnect Banner */}
      <CloudSyncBanner
        entityLabel="账号"
        pendingCount={pendingSyncUserIds.length}
        isCloudSynced={isCloudSynced}
        isSyncingCloud={isSyncingCloud}
        onRetryCloudSync={onRetryCloudSync}
        canSync={isAdmin}
        pendingTitle={`当前有 ${pendingSyncUserIds.length} 个账号的变更尚未写入 SQLite 服务端`}
        pendingDescription="未同步写入服务端的账号/密码修改仅暂存在当前浏览器本地，其他电脑暂无法使用。连接恢复后可点击右侧按钮立即写入。"
        retryButtonLabel="立即写入服务端"
        syncingButtonLabel="正在写入账号..."
      />

      {/* Users Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {(Array.isArray(users) ? users : []).map((u) => {
          const isCurrent = u.id === currentUser.id;
          const isUserEditing = editingUserId === u.id;
          const isResettingPwd = resetPwdUserId === u.id;
          const isDisabled = u.status === 'disabled';
          const isPendingCloudSync = pendingSyncUserIds.includes(u.id);
          const safeUserSealIds = Array.isArray(u.authorizedSealIds) ? u.authorizedSealIds : [];
          const safeSeals = Array.isArray(seals) ? seals : [];

          const userSeals =
            u.role === 'admin'
              ? safeSeals
              : safeSeals.filter(
                  (s) =>
                    safeUserSealIds.includes(s.id) ||
                    (Array.isArray(s.authorizedUserIds) && s.authorizedUserIds.includes(u.id))
                );

          return (
            <div
              key={u.id}
              className={`bg-white rounded-2xl border p-5 transition-all shadow-xs flex flex-col justify-between ${
                isCurrent
                  ? 'border-red-500 ring-2 ring-red-100 shadow-md'
                  : isDisabled
                  ? 'border-gray-200 bg-gray-50/70 opacity-80'
                  : 'border-gray-200 hover:border-gray-300'
              }`}
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-3">
                    <div className="w-12 h-12 rounded-2xl bg-red-50 border border-red-100 flex items-center justify-center text-2xl shadow-xs">
                      {u.avatar}
                    </div>
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-bold text-gray-900 text-sm">{u.name}</span>
                        {isCurrent && (
                          <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-red-600 text-white">
                            当前登录
                          </span>
                        )}
                        {isDisabled && (
                          <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-gray-200 text-gray-700">
                            已停用
                          </span>
                        )}
                        {isPendingCloudSync && (
                          <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-200">
                            待写入服务端
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-gray-500 mt-0.5">{u.department} · {u.title}</p>
                    </div>
                  </div>

                  <span
                    className={`px-2 py-0.5 rounded text-[11px] font-semibold shrink-0 ${
                      u.role === 'admin'
                        ? 'bg-red-100 text-red-700'
                        : u.role === 'signer'
                        ? 'bg-blue-100 text-blue-700'
                        : 'bg-amber-100 text-amber-700'
                    }`}
                  >
                    {u.isPlatformAdmin
                      ? '平台管理员'
                      : u.role === 'admin'
                        ? '公司管理员'
                        : u.role === 'signer'
                          ? '盖章签署人'
                          : '内控审计'}
                  </span>
                </div>

                <div className="mt-4 pt-3 border-t border-gray-100 text-xs space-y-1.5 text-gray-600">
                  <p className="flex justify-between">
                    <span className="text-gray-400">登录账号：</span>
                    <span className="font-mono font-semibold text-gray-800">{u.username || u.name}</span>
                  </p>
                  <p className="flex justify-between">
                    <span className="text-gray-400">联系电话：</span>
                    <span className="font-mono text-gray-700">{u.phone}</span>
                  </p>
                  <p className="flex justify-between">
                    <span className="text-gray-400">工作邮箱：</span>
                    <span className="text-gray-700 truncate max-w-[180px]">{u.email}</span>
                  </p>
                  <p className="flex justify-between items-center">
                    <span className="text-gray-400">可用印章：</span>
                    <span className="font-semibold text-red-600">
                      {u.role === 'admin' ? '全部印章 (全权)' : `${userSeals.length} 枚印章`}
                    </span>
                  </p>
                </div>

                {/* Seals badges */}
                <div className="mt-3 flex flex-wrap gap-1">
                  {u.role === 'admin' ? (
                    <span className="text-[10px] bg-red-50 text-red-700 px-2 py-0.5 rounded-full border border-red-100 font-medium">
                      ★ 拥有全部印章管理与盖章权限
                    </span>
                  ) : userSeals.length > 0 ? (
                    userSeals.map((s) => (
                      <span key={s.id} className="text-[10px] bg-gray-100 text-gray-700 px-2 py-0.5 rounded-full border border-gray-200">
                        {s.name}
                      </span>
                    ))
                  ) : (
                    <span className="text-[10px] bg-gray-50 text-gray-400 px-2 py-0.5 rounded-full italic">
                      暂无分配印章 (联系管理员授权)
                    </span>
                  )}
                </div>

                {resetPwdSuccessId === u.id && (
                  <div className="mt-3 p-2 bg-emerald-50 border border-emerald-200 rounded-lg text-[11px] text-emerald-700 font-medium">
                    已成功重置该账号的登录密码
                  </div>
                )}

                {/* Inline Reset Password for Admin */}
                {isResettingPwd && isAdmin && (
                  <div className="mt-3 p-3 bg-slate-50 rounded-xl border border-slate-200 space-y-2">
                    <p className="text-[11px] font-bold text-gray-800 flex items-center gap-1">
                      <KeyRound className="w-3.5 h-3.5 text-red-600" />
                      为「{u.name}」重置登录密码：
                    </p>
                    {resetPwdError && (
                      <p className="text-[11px] text-red-600">{resetPwdError}</p>
                    )}
                    <input
                      type="password"
                      value={resetPwdValue}
                      onChange={(e) => setResetPwdValue(e.target.value)}
                      placeholder={`输入新密码（至少 ${MIN_PASSWORD_LENGTH} 位）`}
                      className="w-full px-2.5 py-1.5 border border-gray-300 rounded-lg text-xs bg-white focus:outline-none focus:ring-2 focus:ring-red-500"
                    />
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleConfirmResetPassword(u.id)}
                        className="flex-1 py-1 bg-red-600 hover:bg-red-700 text-white text-[11px] font-bold rounded"
                      >
                        确认重置
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setResetPwdUserId(null);
                          setResetPwdValue('');
                          setResetPwdError('');
                        }}
                        className="px-2.5 py-1 bg-white border border-gray-300 text-gray-600 text-[11px] rounded"
                      >
                        取消
                      </button>
                    </div>
                  </div>
                )}

                {/* Inline Edit Permissions for Admin */}
                {isUserEditing && isAdmin && (
                  <div className="mt-3 p-3 bg-gray-50 rounded-xl border border-gray-200 space-y-2">
                    <p className="text-[11px] font-bold text-gray-700">勾选授权印章：</p>
                    <div className="max-h-32 overflow-y-auto space-y-1">
                      {safeSeals.map((s) => {
                        const hasSeal = safeUserSealIds.includes(s.id);
                        return (
                          <label key={s.id} className="flex items-center gap-2 text-xs text-gray-700 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={hasSeal}
                              onChange={(e) => {
                                const nextSeals = e.target.checked
                                  ? [...safeUserSealIds, s.id]
                                  : safeUserSealIds.filter((id) => id !== s.id);
                                onUpdateUserPermissions(u.id, nextSeals);
                              }}
                              className="rounded text-red-600"
                            />
                            <span className="truncate">{s.name}</span>
                          </label>
                        );
                      })}
                    </div>
                    <button
                      type="button"
                      onClick={() => setEditingUserId(null)}
                      className="w-full text-center text-[11px] text-red-600 hover:text-red-700 font-bold py-1 bg-white border rounded"
                    >
                      完成授权
                    </button>
                  </div>
                )}
              </div>

              {/* Action Footer (No password-free switching!) */}
              <div className="mt-4 pt-3 border-t border-gray-100 flex items-center justify-between gap-2">
                <span className="flex-1 text-[11px] text-gray-500 py-1.5 px-2.5 bg-gray-50 rounded-lg flex items-center gap-1.5">
                  <Lock className="w-3 h-3 text-gray-400 shrink-0" />
                  <span className="truncate">
                    {isCurrent
                      ? '当前已登录会话'
                      : isDisabled
                      ? '账号已停用'
                      : '需账密登录后操作'}
                  </span>
                </span>

                {isAdmin && (
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        setResetPwdUserId(isResettingPwd ? null : u.id);
                        setResetPwdValue('');
                        setResetPwdError('');
                      }}
                      title="重置登录密码"
                      aria-label={`重置 ${u.name} 登录密码`}
                      className="p-1.5 text-gray-500 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors border border-gray-200"
                    >
                      <KeyRound className="w-3.5 h-3.5" />
                    </button>

                    {u.role !== 'admin' && (
                      <>
                        <button
                          type="button"
                          onClick={() => setEditingUserId(isUserEditing ? null : u.id)}
                          title="配置印章授权"
                          aria-label={`配置 ${u.name} 印章授权`}
                          className="p-1.5 text-gray-500 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors border border-gray-200"
                        >
                          <Edit2 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onToggleUserStatus(u.id)}
                          title={isDisabled ? '恢复启用账号' : '停用该账号'}
                          className={`px-2 py-1 text-[11px] font-medium rounded-lg border transition-colors ${
                            isDisabled
                              ? 'text-emerald-700 border-emerald-200 hover:bg-emerald-50'
                              : 'text-amber-700 border-amber-200 hover:bg-amber-50'
                          }`}
                        >
                          {isDisabled ? '启用' : '停用'}
                        </button>
                        {users.length > 1 && (
                          <button
                            type="button"
                            onClick={() => onDeleteUser(u.id)}
                            title="删除用户"
                            aria-label={`删除 ${u.name}`}
                            className="p-1.5 text-gray-500 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors border border-gray-200"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </>
                    )}
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};

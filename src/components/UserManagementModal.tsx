import React, { useState } from 'react';
import { User, UserRole, Seal } from '../types/index.ts';
import { Users, UserPlus, Shield, Check, Trash2, Edit2, X, AlertCircle } from './Icons.tsx';

interface UserManagementModalProps {
  isOpen: boolean;
  onClose?: () => void;
  users: User[];
  seals: Seal[];
  currentUser: User;
  onAddUser: (user: Omit<User, 'id' | 'createdAt'>) => void;
  onUpdateUserPermissions: (userId: string, sealIds: string[]) => void;
  onDeleteUser: (userId: string) => void;
  onSwitchUser: (user: User) => void;
}

const AVATAR_OPTIONS = ['👨‍💼', '👩‍💼', '👨‍⚖️', '👩‍⚖️', '🧑‍💻', '👩‍💻', '🧐', '🧑‍💼', '👷‍♂️'];

export const UserManagementModal: React.FC<UserManagementModalProps> = ({
  users,
  seals,
  currentUser,
  onAddUser,
  onUpdateUserPermissions,
  onDeleteUser,
  onSwitchUser,
}) => {
  const [showAddForm, setShowAddForm] = useState(false);
  const [editingUserId, setEditingUserId] = useState<string | null>(null);

  // New user form state
  const [name, setName] = useState('');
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
      setSelectedSealIds(selectedSealIds.filter(id => id !== sealId));
    } else {
      setSelectedSealIds([...selectedSealIds, sealId]);
    }
  };

  const handleCreateUser = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setFormError('请输入用户真实姓名');
      return;
    }

    onAddUser({
      name: name.trim(),
      role,
      title: title.trim() || (role === 'admin' ? '系统管理员' : '签署经办人'),
      department: department.trim() || '业务部',
      email: email.trim() || `${name.trim().toLowerCase()}@company.com`,
      phone: phone.trim() || '138-0000-0000',
      avatar,
      authorizedSealIds: selectedSealIds,
    });

    // Reset form
    setName('');
    setTitle('');
    setSelectedSealIds([]);
    setShowAddForm(false);
    setFormError('');
  };

  return (
    <div className="space-y-6">
      {/* Top Banner & Action */}
      <div className="bg-white rounded-2xl border border-gray-200 p-5 shadow-xs flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-bold text-gray-900">用户权限与印章授权管理</h1>
            <span className="text-xs px-2.5 py-0.5 rounded-full bg-red-100 text-red-700 font-bold">
              共 {users.length} 位系统用户
            </span>
          </div>
          <p className="text-xs text-gray-500 mt-1">
            管理员可新增盖章用户、指派印章使用权限，随时切换当前操作人进行盖章体验。
          </p>
        </div>

        {isAdmin ? (
          <button
            onClick={() => setShowAddForm(!showAddForm)}
            className="flex items-center gap-1.5 px-4 py-2 bg-red-600 hover:bg-red-700 text-white rounded-xl text-xs font-bold shadow-xs transition-colors shrink-0"
          >
            <UserPlus className="w-4 h-4" />
            <span>{showAddForm ? '收起表单' : '新增盖章用户'}</span>
          </button>
        ) : (
          <div className="text-xs text-amber-700 bg-amber-50 px-3 py-1.5 rounded-lg border border-amber-200 flex items-center gap-1.5">
            <Shield className="w-4 h-4 text-amber-600" />
            <span>当前为普通用户视图（切换为管理员可添加用户）</span>
          </div>
        )}
      </div>

      {/* Add User Form Drawer */}
      {showAddForm && (
        <form onSubmit={handleCreateUser} className="bg-white rounded-2xl border-2 border-red-100 p-6 shadow-sm space-y-4">
          <div className="flex items-center justify-between border-b pb-3">
            <h2 className="text-sm font-bold text-gray-900 flex items-center gap-2">
              <UserPlus className="w-4 h-4 text-red-600" />
              <span>录入新用户并指派可用印章</span>
            </h2>
            <button
              type="button"
              onClick={() => setShowAddForm(false)}
              className="text-gray-400 hover:text-gray-600"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {formError && (
            <div className="p-2.5 bg-red-50 text-red-700 rounded-lg text-xs flex items-center gap-1.5">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{formError}</span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-bold text-gray-700 mb-1">姓名 *</label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="例如：周敏"
                className="w-full px-3 py-2 border rounded-lg text-xs focus:ring-2 focus:ring-red-500"
                required
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-gray-700 mb-1">系统角色 *</label>
              <select
                value={role}
                onChange={(e) => setRole(e.target.value as UserRole)}
                className="w-full px-3 py-2 border rounded-lg text-xs focus:ring-2 focus:ring-red-500"
              >
                <option value="signer">盖章签署员 (可使用授权的印章盖章)</option>
                <option value="admin">系统管理员 (全权管理印章库与全部用户)</option>
                <option value="auditor">审计员 (只读查看存证防伪日志)</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-gray-700 mb-1">所属部门</label>
              <input
                type="text"
                value={department}
                onChange={(e) => setDepartment(e.target.value)}
                placeholder="例如：大客户业务部"
                className="w-full px-3 py-2 border rounded-lg text-xs focus:ring-2 focus:ring-red-500"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-gray-700 mb-1">职务头衔</label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="例如：商务经理"
                className="w-full px-3 py-2 border rounded-lg text-xs focus:ring-2 focus:ring-red-500"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-gray-700 mb-1">联系电话</label>
              <input
                type="text"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="138 **** ****"
                className="w-full px-3 py-2 border rounded-lg text-xs focus:ring-2 focus:ring-red-500"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-gray-700 mb-1">工作邮箱</label>
              <input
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
            <div className="flex items-center gap-2">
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
                    <div className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 ${
                      isChecked ? 'bg-red-600 border-red-600 text-white' : 'border-gray-300'
                    }`}>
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
              保存并创建用户
            </button>
          </div>
        </form>
      )}

      {/* Users Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {users.map((u) => {
          const isCurrent = u.id === currentUser.id;
          const isUserEditing = editingUserId === u.id;
          // Authorized seals for this user
          const userSeals = u.role === 'admin'
            ? seals
            : seals.filter(s => u.authorizedSealIds.includes(s.id) || s.authorizedUserIds.includes(u.id));

          return (
            <div
              key={u.id}
              className={`bg-white rounded-2xl border p-5 transition-all shadow-xs flex flex-col justify-between ${
                isCurrent
                  ? 'border-red-500 ring-2 ring-red-100 shadow-md'
                  : 'border-gray-200 hover:border-gray-300'
              }`}
            >
              <div>
                <div className="flex items-start justify-between">
                  <div className="flex items-center gap-3">
                    <div className="w-12 h-12 rounded-2xl bg-red-50 border border-red-100 flex items-center justify-center text-2xl shadow-xs">
                      {u.avatar}
                    </div>
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-gray-900 text-sm">{u.name}</span>
                        {isCurrent && (
                          <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-red-600 text-white">
                            当前操作人
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-gray-500 mt-0.5">{u.department} · {u.title}</p>
                    </div>
                  </div>

                  <span className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
                    u.role === 'admin'
                      ? 'bg-red-100 text-red-700'
                      : u.role === 'signer'
                      ? 'bg-blue-100 text-blue-700'
                      : 'bg-amber-100 text-amber-700'
                  }`}>
                    {u.role === 'admin' ? '系统管理员' : u.role === 'signer' ? '盖章签署人' : '内控审计'}
                  </span>
                </div>

                <div className="mt-4 pt-3 border-t border-gray-100 text-xs space-y-1.5 text-gray-600">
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

                {/* Inline Edit Permissions for Admin */}
                {isUserEditing && (
                  <div className="mt-3 p-3 bg-gray-50 rounded-xl border border-gray-200 space-y-2">
                    <p className="text-[11px] font-bold text-gray-700">勾选授权印章：</p>
                    <div className="max-h-32 overflow-y-auto space-y-1">
                      {seals.map((s) => {
                        const hasSeal = u.authorizedSealIds.includes(s.id);
                        return (
                          <label key={s.id} className="flex items-center gap-2 text-xs text-gray-700 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={hasSeal}
                              onChange={(e) => {
                                const nextSeals = e.target.checked
                                  ? [...u.authorizedSealIds, s.id]
                                  : u.authorizedSealIds.filter(id => id !== s.id);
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
                      onClick={() => setEditingUserId(null)}
                      className="w-full text-center text-[11px] text-red-600 hover:text-red-700 font-bold py-1 bg-white border rounded"
                    >
                      完成授权
                    </button>
                  </div>
                )}
              </div>

              {/* Action Buttons */}
              <div className="mt-4 pt-3 border-t border-gray-100 flex items-center justify-between gap-2">
                {!isCurrent ? (
                  <button
                    onClick={() => onSwitchUser(u)}
                    className="flex-1 py-1.5 px-3 rounded-lg text-xs font-bold text-red-600 bg-red-50 hover:bg-red-100 border border-red-200 transition-colors text-center"
                  >
                    切换为该用户操作
                  </button>
                ) : (
                  <span className="flex-1 text-center text-xs text-gray-400 py-1.5 bg-gray-50 rounded-lg">
                    正在以该身份登录
                  </span>
                )}

                {isAdmin && u.role !== 'admin' && (
                  <div className="flex items-center gap-1">
                    <button
                      onClick={() => setEditingUserId(isUserEditing ? null : u.id)}
                      title="配置印章授权"
                      className="p-1.5 text-gray-500 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors border border-gray-200"
                    >
                      <Edit2 className="w-3.5 h-3.5" />
                    </button>
                    {users.length > 1 && (
                      <button
                        onClick={() => onDeleteUser(u.id)}
                        title="删除用户"
                        className="p-1.5 text-gray-500 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors border border-gray-200"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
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

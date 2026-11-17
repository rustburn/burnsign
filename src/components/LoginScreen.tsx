import React, { useState, useEffect } from 'react';
import { Stamp, Lock, Eye, EyeOff, AlertCircle, ShieldCheck } from './Icons.tsx';

interface LoginScreenProps {
  onLogin: (account: string, password: string) => Promise<{ ok: true } | { ok: false; message: string }>;
  isCloudSynced: boolean;
  cloudUsersLoaded?: boolean;
}

export const LoginScreen: React.FC<LoginScreenProps> = ({
  onLogin,
  isCloudSynced,
  cloudUsersLoaded = false,
}) => {
  const [account, setAccount] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [failedAttempts, setFailedAttempts] = useState(0);
  const [lockUntilMs, setLockUntilMs] = useState<number>(0);
  const [remainingSeconds, setRemainingSeconds] = useState(0);

  useEffect(() => {
    if (!lockUntilMs) {
      setRemainingSeconds(0);
      return;
    }
    const update = () => {
      const diff = Math.max(0, Math.ceil((lockUntilMs - Date.now()) / 1000));
      setRemainingSeconds(diff);
      if (diff <= 0) {
        setLockUntilMs(0);
        setFailedAttempts(0);
      }
    };
    update();
    const timer = window.setInterval(update, 500);
    return () => window.clearInterval(timer);
  }, [lockUntilMs]);

  const isTemporarilyLocked = remainingSeconds > 0;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    if (isTemporarilyLocked) {
      setErrorMessage(`连续输错密码次数过多，请等待 ${remainingSeconds} 秒后再试`);
      return;
    }

    setIsSubmitting(true);
    try {
      const result = await onLogin(account, password);
      if (!result.ok) {
        const nextFailures = failedAttempts + 1;
        setFailedAttempts(nextFailures);
        if (nextFailures >= 5) {
          setLockUntilMs(Date.now() + 15_000);
          setErrorMessage('连续多次密码校验失败，请 15 秒后重试或联系管理员重置密码');
        } else {
          setErrorMessage(result.message);
        }
        return;
      }

      setErrorMessage('');
      setFailedAttempts(0);
      setLockUntilMs(0);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col lg:grid lg:grid-cols-12">
      {/* Left Institutional Brand & Security Overview */}
      <aside className="lg:col-span-6 bg-slate-900 text-white px-6 py-8 sm:px-12 lg:px-16 lg:py-14 flex flex-col justify-between">
        <div>
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-red-600 flex items-center justify-center text-white shrink-0">
              <Stamp className="w-5 h-5" />
            </div>
            <div className="flex items-baseline gap-2.5">
              <span className="text-xl font-bold tracking-tight whitespace-nowrap">SignCraft</span>
              <span className="text-xs text-slate-400 whitespace-nowrap">电子签章与存证平台</span>
            </div>
          </div>

          <div className="mt-10 lg:mt-16 max-w-lg">
            <h1 className="text-2xl sm:text-3xl lg:text-4xl font-bold tracking-tight text-white leading-tight [text-wrap:balance]">
              企业级电子印章管控与在线签署工作台
            </h1>
            <p className="mt-4 text-sm sm:text-base text-slate-300 leading-relaxed">
              面向多部门、多签章角色的企业签署中台。平台实行实名账号密码准入与最小权限隔离，保障每一份合同文档的用印合规与存证可溯。
            </p>
          </div>
        </div>

        {/* Structured Security Policy Summary (desktop / tablet) */}
        <div className="hidden lg:block mt-12 pt-8 border-t border-slate-800 space-y-5 max-w-lg">
          <div className="flex items-start gap-3.5">
            <span className="text-xs font-mono text-red-400 pt-0.5 tabular-nums">01.</span>
            <div>
              <h2 className="text-sm font-semibold text-white">实名账号与密码校验准入</h2>
              <p className="text-xs text-slate-400 mt-1 leading-relaxed">
                未通过身份验证无法进入工作台；切换操作人必须退出当前会话并重新输入对应账号密码。
              </p>
            </div>
          </div>
          <div className="flex items-start gap-3.5">
            <span className="text-xs font-mono text-red-400 pt-0.5 tabular-nums">02.</span>
            <div>
              <h2 className="text-sm font-semibold text-white">印章分级授权与人员隔离</h2>
              <p className="text-xs text-slate-400 mt-1 leading-relaxed">
                公章、合同章、财务章与跨页骑缝章均受管理员权限管控，签署员仅可调取获批印章。
              </p>
            </div>
          </div>
          <div className="flex items-start gap-3.5">
            <span className="text-xs font-mono text-red-400 pt-0.5 tabular-nums">03.</span>
            <div>
              <h2 className="text-sm font-semibold text-white">全链路防篡改审计存证</h2>
              <p className="text-xs text-slate-400 mt-1 leading-relaxed">
                账号登录、印章授权、落印定稿与 PDF 导出全程生成防伪摘要指纹。
              </p>
            </div>
          </div>
        </div>

        <div className="hidden lg:flex items-center justify-between text-xs text-slate-400 pt-8 border-t border-slate-800/80">
          <span>SignCraft 企业电子签章系统</span>
          <span className="tabular-nums">
            {!cloudUsersLoaded
              ? '正在连接 SQLite 服务端账号库...'
              : isCloudSynced
              ? '数据存储：SQLite 数据库 + 文件目录直存'
              : '服务端暂未响应 · 本地缓存模式'}
          </span>
        </div>
      </aside>

      {/* Right Authentication Form */}
      <main className="lg:col-span-6 flex-1 flex items-center justify-center px-5 py-10 sm:px-10 bg-slate-50">
        <div className="w-full max-w-md bg-white rounded-2xl border border-slate-200 p-7 sm:p-9 shadow-sm">
          <div className="flex items-center gap-2.5 text-red-600 mb-2">
            <ShieldCheck className="w-5 h-5" />
            <span className="text-xs font-semibold tracking-wide">身份认证入口</span>
          </div>

          <h2 className="text-xl sm:text-2xl font-bold text-slate-900">平台账号登录</h2>
          <p className="text-xs sm:text-sm text-slate-500 mt-1.5">
            请输入您的登录账号与密码进入电子签章工作台
          </p>

          <form onSubmit={handleSubmit} className="mt-6 space-y-5" noValidate>
            {errorMessage && (
              <div
                role="alert"
                className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 flex items-start gap-2"
              >
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
                <span>{errorMessage}</span>
              </div>
            )}

            <div>
              <label
                htmlFor="login-account"
                className="block text-xs font-semibold text-slate-700 mb-1.5"
              >
                登录账号
              </label>
              <input
                id="login-account"
                name="account"
                type="text"
                autoComplete="username"
                autoFocus
                value={account}
                onChange={(e) => {
                  setAccount(e.target.value);
                  if (errorMessage) setErrorMessage('');
                }}
                placeholder="请输入登录账号（如：黄微）"
                className="w-full h-11 px-3.5 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-red-600 focus:border-red-600 transition-colors"
                required
              />
            </div>

            <div>
              <label
                htmlFor="login-password"
                className="block text-xs font-semibold text-slate-700 mb-1.5"
              >
                登录密码
              </label>
              <div className="relative">
                <input
                  id="login-password"
                  name="password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    if (errorMessage) setErrorMessage('');
                  }}
                  placeholder="请输入登录密码"
                  className="w-full h-11 pl-3.5 pr-11 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-red-600 focus:border-red-600 transition-colors"
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? '隐藏密码' : '显示密码'}
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 w-8 h-8 flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={isTemporarilyLocked || isSubmitting}
              className="w-full h-11 px-4 rounded-xl bg-red-600 hover:bg-red-700 disabled:bg-slate-300 disabled:cursor-not-allowed text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors focus:outline-none focus:ring-2 focus:ring-red-600 focus:ring-offset-2"
            >
              <Lock className="w-4 h-4" />
              <span>
                {isTemporarilyLocked
                  ? `请等待 ${remainingSeconds} 秒后重试`
                  : isSubmitting
                  ? '正在校验账号与云端状态...'
                  : '登录平台'}
              </span>
            </button>
          </form>

          <div className="mt-6 pt-5 border-t border-slate-100 text-xs text-slate-500 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1.5">
            <span>已禁用免密快速切换</span>
            <span className="text-slate-400">如需开通或重置账号请联系管理员</span>
          </div>
        </div>
      </main>
    </div>
  );
};

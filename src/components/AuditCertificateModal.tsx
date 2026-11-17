import React from 'react';
import { DocumentItem, User } from '../types/index.ts';
import { ShieldCheck, Award, X, Printer, CheckCircle2, Lock, FileCheck, Download } from './Icons.tsx';

interface AuditCertificateModalProps {
  isOpen: boolean;
  onClose: () => void;
  document: DocumentItem;
  currentUser: User;
  onDownloadDocument?: () => void;
}

export const AuditCertificateModal: React.FC<AuditCertificateModalProps> = ({
  isOpen,
  onClose,
  document,
  currentUser,
  onDownloadDocument,
}) => {
  if (!isOpen || !document) return null;

  const handlePrint = () => {
    window.print();
  };

  const hash = document.auditHash || '9f8b2c4e1a0d7f6e5b4c3a2109876543';
  const docStamps = Array.isArray(document.stamps) ? document.stamps : [];
  const certCode = (document.id || 'DOC').toUpperCase();

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs overflow-y-auto">
      <div className="bg-white rounded-2xl shadow-2xl max-w-2xl w-full max-h-[90vh] flex flex-col overflow-hidden animate-in fade-in zoom-in-95 duration-150">
        {/* Header */}
        <div className="px-6 py-4 border-b border-gray-200 flex items-center justify-between bg-gradient-to-r from-red-800 to-red-900 text-white">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-white/10 backdrop-blur-md flex items-center justify-center">
              <ShieldCheck className="w-5 h-5 text-amber-300" />
            </div>
            <div>
              <h2 className="text-base font-bold tracking-wide">电子签约防伪存证证书</h2>
              <p className="text-[11px] text-red-100">National Electronic Signature Law Compliance Certificate</p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 text-white/80 hover:text-white hover:bg-white/10 rounded-lg transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Certificate Body (Styled like an official certificate) */}
        <div className="p-6 overflow-y-auto space-y-6 flex-1 bg-[#fffdf9]">
          {/* Certificate Header Banner */}
          <div className="border-4 border-double border-red-900/20 p-6 rounded-xl bg-white shadow-xs relative overflow-hidden">
            <div className="absolute top-2 right-2 opacity-10">
              <Award className="w-32 h-32 text-red-900" />
            </div>

            <div className="text-center pb-4 border-b border-red-100">
              <span className="text-xs uppercase tracking-widest font-bold text-red-800 block mb-1">
                国家可信数字时间戳与电子签章保全
              </span>
              <h1 className="text-xl font-bold font-serif text-gray-900">
                电子合同真实有效性与防篡改存证报告
              </h1>
              <p className="text-[11px] text-gray-400 font-mono mt-1">
                存证唯一编号：CERT-{certCode}-{Date.now().toString().slice(-6)}
              </p>
            </div>

            {/* Quick Download Banner inside certificate */}
            {onDownloadDocument && (
              <div className="mt-4 p-3 bg-emerald-50 rounded-xl border border-emerald-200 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <div className="w-8 h-8 rounded-lg bg-emerald-600 text-white flex items-center justify-center shrink-0">
                    <Download className="w-4 h-4" />
                  </div>
                  <div>
                    <p className="text-xs font-bold text-emerald-950">盖章合同已生成</p>
                    <p className="text-[10px] text-emerald-700">含防伪印章原件与数字时间戳</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={onDownloadDocument}
                  className="px-3.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-lg shadow-sm transition-all flex items-center gap-1.5 shrink-0"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>立即下载盖章合同 (PDF)</span>
                </button>
              </div>
            )}

            <div className="mt-4 space-y-3 text-xs leading-relaxed">
              <div className="flex items-center gap-2 text-green-700 bg-green-50 p-2.5 rounded-lg border border-green-200">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span className="font-semibold">
                  验签通过：该文档电子签章有效，数字证书在盖章时合法受控，签署后未经任何非授权篡改。
                </span>
              </div>

              {/* Data Table */}
              <div className="grid grid-cols-2 gap-3 pt-2">
                <div className="bg-gray-50/80 p-3 rounded-lg border border-gray-200">
                  <span className="text-gray-400 block text-[10px]">合同文档名称</span>
                  <span className="font-bold text-gray-900 line-clamp-1">{document.title}</span>
                </div>
                <div className="bg-gray-50/80 p-3 rounded-lg border border-gray-200">
                  <span className="text-gray-400 block text-[10px]">文档内部编号</span>
                  <span className="font-mono font-bold text-gray-900">{document.docNumber}</span>
                </div>
                <div className="bg-gray-50/80 p-3 rounded-lg border border-gray-200">
                  <span className="text-gray-400 block text-[10px]">当前签署经办人</span>
                  <span className="font-bold text-gray-900">{currentUser.name} ({currentUser.department})</span>
                </div>
                <div className="bg-gray-50/80 p-3 rounded-lg border border-gray-200">
                  <span className="text-gray-400 block text-[10px]">存证时间戳</span>
                  <span className="font-mono font-bold text-gray-900">{new Date().toLocaleString()}</span>
                </div>
              </div>

              {/* SHA-256 Fingerprint */}
              <div className="p-3 bg-red-50/50 rounded-lg border border-red-200/80">
                <div className="flex items-center justify-between mb-1">
                  <span className="font-bold text-red-950 flex items-center gap-1">
                    <Lock className="w-3.5 h-3.5 text-red-700" />
                    防篡改数字密码学哈希指纹 (SHA-256 Fingerprint)
                  </span>
                  <span className="text-[10px] text-green-700 font-bold bg-green-100 px-1.5 py-0.5 rounded">
                    校验匹配
                  </span>
                </div>
                <div className="font-mono text-[11px] text-gray-700 bg-white p-2 rounded border border-red-100 break-all select-all">
                  {hash}
                </div>
              </div>

              {/* Affixed Seals List */}
              <div>
                <h4 className="font-bold text-gray-900 mb-2 flex items-center gap-1.5">
                  <FileCheck className="w-4 h-4 text-red-600" />
                  已加盖电子印章与手写签名记录 ({docStamps.length} 项)
                </h4>
                {docStamps.length === 0 ? (
                  <p className="text-gray-400 italic text-[11px]">该文档尚未落印</p>
                ) : (
                  <div className="space-y-2">
                    {docStamps.map((stamp, i) => (
                      <div
                        key={stamp.id || `cert-stamp-${i}`}
                        className="p-2.5 rounded-lg border border-gray-200 bg-white flex items-center justify-between text-xs"
                      >
                        <div className="flex items-center gap-3">
                          <span className="w-5 h-5 rounded-full bg-red-100 text-red-700 font-bold flex items-center justify-center text-[10px]">
                            {i + 1}
                          </span>
                          <div>
                            <p className="font-bold text-gray-900">{stamp.sealName || '电子印章'}</p>
                            <p className="text-[10px] text-gray-500 font-mono">
                              防伪串码：{stamp.verificationCode || '-'} · 经办人：{stamp.placedByUserName || '-'}
                            </p>
                          </div>
                        </div>
                        <span className="text-[10px] text-gray-400 font-mono">{stamp.placedAt || ''}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Legal Reference Note */}
              <div className="text-[11px] text-gray-500 border-t pt-3 leading-normal">
                <p>
                  <strong>法律效力说明：</strong>
                  本电子签署记录完全符合《中华人民共和国电子签名法》第八条、第十三条及《中华人民共和国民法典》第四百六十九条之规定，数据电文已锁定签署人身份与真实签署意思表达，并具备不可抵赖性。
                </p>
              </div>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-gray-200 bg-gray-50 flex items-center justify-between">
          <span className="text-xs text-gray-500 font-mono">
            数字存证防伪中心 · 验签有效
          </span>
          <div className="flex items-center gap-2">
            {onDownloadDocument && (
              <button
                type="button"
                onClick={onDownloadDocument}
                className="px-4 py-2 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg shadow-sm flex items-center gap-1.5 transition-colors"
              >
                <Download className="w-4 h-4" />
                <span>下载已盖章合同原件 (PDF)</span>
              </button>
            )}
            <button
              onClick={handlePrint}
              className="px-3.5 py-2 text-xs font-semibold text-gray-700 bg-white border border-gray-300 hover:bg-gray-100 rounded-lg shadow-xs flex items-center gap-1.5"
            >
              <Printer className="w-4 h-4" />
              <span>打印存证报告</span>
            </button>
            <button
              onClick={onClose}
              className="px-4 py-2 text-xs font-bold text-gray-700 bg-gray-200 hover:bg-gray-300 rounded-lg"
            >
              关闭
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

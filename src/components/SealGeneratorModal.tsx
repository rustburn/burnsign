import React, { useState } from 'react';
import { Seal, SealType, User } from '../types/index.ts';
import {
  generateRoundCompanySealSvg,
  generateOvalContractSealSvg,
  generateSquarePersonalSealSvg,
  svgToDataUrl,
} from '../utils/sealSvgGenerator.ts';
import { Sparkles, X, Check } from './Icons.tsx';

interface SealGeneratorModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSaveSeal: (seal: Omit<Seal, 'id' | 'createdAt' | 'usageCount'>) => void;
  allUsers: User[];
  currentUserId: string;
}

export const SealGeneratorModal: React.FC<SealGeneratorModalProps> = ({
  isOpen,
  onClose,
  onSaveSeal,
  allUsers,
  currentUserId,
}) => {
  const [sealType, setSealType] = useState<SealType>('company');
  const [companyName, setCompanyName] = useState<string>('北京华创数字科技有限公司');
  const [subText, setSubText] = useState<string>('合同专用章');
  const [personName, setPersonName] = useState<string>('张建国');
  const [personTitle, setPersonTitle] = useState<string>('印');
  const [securityCode, setSecurityCode] = useState<string>(
    '1101080' + Math.floor(100000 + Math.random() * 900000)
  );
  const [sealColor, setSealColor] = useState<string>('#d32029');
  const [authorizedUserIds, setAuthorizedUserIds] = useState<string[]>([currentUserId]);

  if (!isOpen) return null;

  // Generate live SVG based on current parameters
  let previewSvg = '';
  let defaultW = 155;
  let defaultH = 155;

  if (sealType === 'company') {
    previewSvg = generateRoundCompanySealSvg(companyName, securityCode, sealColor);
    defaultW = 155;
    defaultH = 155;
  } else if (sealType === 'contract' || sealType === 'finance') {
    previewSvg = generateOvalContractSealSvg(
      companyName,
      sealType === 'finance' ? '财务专用章' : subText,
      securityCode,
      sealColor
    );
    defaultW = 165;
    defaultH = 115;
  } else {
    // legal / personal
    previewSvg = generateSquarePersonalSealSvg(personName, personTitle, sealColor);
    defaultW = 100;
    defaultH = 100;
  }

  const previewDataUrl = svgToDataUrl(previewSvg);

  const handleToggleUserAuth = (userId: string) => {
    if (authorizedUserIds.includes(userId)) {
      setAuthorizedUserIds(authorizedUserIds.filter(id => id !== userId));
    } else {
      setAuthorizedUserIds([...authorizedUserIds, userId]);
    }
  };

  const handleSave = () => {
    let name = '';
    if (sealType === 'company') {
      name = `${companyName} 公章`;
    } else if (sealType === 'contract') {
      name = `${companyName} ${subText}`;
    } else if (sealType === 'finance') {
      name = `${companyName} 财务专用章`;
    } else {
      name = `${personName} 法人印/私章`;
    }

    onSaveSeal({
      name,
      type: sealType,
      imageUrl: previewDataUrl,
      securityCode: securityCode.trim(),
      ownerOrg: companyName.trim(),
      isTransparent: true,
      defaultWidth: defaultW,
      defaultHeight: defaultH,
      authorizedUserIds,
      createdBy: currentUserId,
      status: 'active',
    });

    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs overflow-y-auto">
      <div className="bg-white rounded-2xl shadow-2xl max-w-2xl w-full max-h-[90vh] flex flex-col overflow-hidden animate-in fade-in zoom-in-95 duration-150">
        {/* Header */}
        <div className="px-6 py-4 border-b border-gray-200 flex items-center justify-between bg-gray-50/80">
          <div>
            <h2 className="text-lg font-bold text-gray-900 flex items-center gap-2">
              <Sparkles className="w-5 h-5 text-red-600" />
              <span>标准电子印章快速生成器</span>
            </h2>
            <p className="text-xs text-gray-500 mt-0.5">依照国家标准印章规范快速生成矢量标准印模与防伪编码</p>
          </div>
          <button
            onClick={onClose}
            className="p-2 text-gray-400 hover:text-gray-600 hover:bg-gray-100 rounded-lg transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Content */}
        <div className="p-6 overflow-y-auto space-y-5 flex-1">
          {/* Type Selector Tabs */}
          <div>
            <label className="block text-xs font-bold text-gray-700 mb-2">选择印章规范类型</label>
            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => setSealType('company')}
                className={`py-2 px-3 rounded-xl border text-center text-xs font-bold transition-all ${
                  sealType === 'company'
                    ? 'border-red-600 bg-red-50 text-red-700 shadow-xs ring-1 ring-red-500'
                    : 'border-gray-200 hover:bg-gray-50 text-gray-700'
                }`}
              >
                🔴 圆形企业公章
              </button>
              <button
                type="button"
                onClick={() => setSealType('contract')}
                className={`py-2 px-3 rounded-xl border text-center text-xs font-bold transition-all ${
                  sealType === 'contract'
                    ? 'border-red-600 bg-red-50 text-red-700 shadow-xs ring-1 ring-red-500'
                    : 'border-gray-200 hover:bg-gray-50 text-gray-700'
                }`}
              >
                ⭕ 椭圆合同专用章
              </button>
              <button
                type="button"
                onClick={() => setSealType('legal')}
                className={`py-2 px-3 rounded-xl border text-center text-xs font-bold transition-all ${
                  sealType === 'legal'
                    ? 'border-red-600 bg-red-50 text-red-700 shadow-xs ring-1 ring-red-500'
                    : 'border-gray-200 hover:bg-gray-50 text-gray-700'
                }`}
              >
                🟥 方形法人/个人私章
              </button>
            </div>
          </div>

          {/* Form and Preview Layout */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5 items-start">
            {/* Input Controls */}
            <div className="space-y-3.5">
              {sealType !== 'legal' ? (
                <>
                  <div>
                    <label className="block text-xs font-bold text-gray-700 mb-1">单位全称 (沿上弧分布)</label>
                    <input
                      type="text"
                      value={companyName}
                      onChange={(e) => setCompanyName(e.target.value)}
                      placeholder="例如：北京华创数字科技有限公司"
                      className="w-full px-3 py-2 border rounded-lg text-xs focus:ring-2 focus:ring-red-500"
                    />
                  </div>

                  {sealType === 'contract' && (
                    <div>
                      <label className="block text-xs font-bold text-gray-700 mb-1">印章横排说明文本</label>
                      <input
                        type="text"
                        value={subText}
                        onChange={(e) => setSubText(e.target.value)}
                        placeholder="例如：合同专用章 / 财务专用章"
                        className="w-full px-3 py-2 border rounded-lg text-xs focus:ring-2 focus:ring-red-500"
                      />
                    </div>
                  )}

                  <div>
                    <label className="block text-xs font-bold text-gray-700 mb-1">13位印章注册防伪码</label>
                    <input
                      type="text"
                      value={securityCode}
                      onChange={(e) => setSecurityCode(e.target.value)}
                      className="w-full px-3 py-2 border rounded-lg text-xs font-mono focus:ring-2 focus:ring-red-500"
                    />
                  </div>
                </>
              ) : (
                <>
                  <div>
                    <label className="block text-xs font-bold text-gray-700 mb-1">姓名 (2-4个汉字)</label>
                    <input
                      type="text"
                      value={personName}
                      onChange={(e) => setPersonName(e.target.value)}
                      placeholder="例如：张建国"
                      className="w-full px-3 py-2 border rounded-lg text-xs focus:ring-2 focus:ring-red-500"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-gray-700 mb-1">印章后缀</label>
                    <select
                      value={personTitle}
                      onChange={(e) => setPersonTitle(e.target.value)}
                      className="w-full px-3 py-2 border rounded-lg text-xs focus:ring-2 focus:ring-red-500"
                    >
                      <option value="印">印 (如：张建国印)</option>
                      <option value="之印">之印</option>
                      <option value="章">章</option>
                    </select>
                  </div>
                </>
              )}

              {/* Ink Color Selector */}
              <div>
                <label className="block text-xs font-bold text-gray-700 mb-1">传统朱砂印泥色泽</label>
                <div className="flex items-center gap-2">
                  {[
                    { label: '标准朱红', color: '#d32029' },
                    { label: '深沉绛红', color: '#cf1322' },
                    { label: '殷红朱砂', color: '#a8071a' },
                    { label: '紫红财务色', color: '#c41d7f' },
                  ].map((c) => (
                    <button
                      key={c.color}
                      type="button"
                      onClick={() => setSealColor(c.color)}
                      className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-[11px] transition-all ${
                        sealColor === c.color ? 'border-gray-900 bg-gray-100 font-bold' : 'border-gray-200'
                      }`}
                    >
                      <span className="w-3 h-3 rounded-full" style={{ backgroundColor: c.color }}></span>
                      <span>{c.label}</span>
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Live SVG Preview Box */}
            <div className="flex flex-col items-center justify-center p-6 border rounded-xl bg-amber-50/20 relative min-h-[220px]">
              <div
                className="max-h-48 flex items-center justify-center filter drop-shadow-sm"
                dangerouslySetInnerHTML={{ __html: previewSvg }}
              />
              <span className="text-[11px] text-gray-500 mt-3 font-serif">
                真实盖印效果预览 (含印泥细微浸润肌理)
              </span>
            </div>
          </div>

          {/* Authorization Grid */}
          <div className="pt-2 border-t border-gray-100">
            <div className="flex items-center justify-between mb-2">
              <label className="block text-xs font-bold text-gray-700">授权可以使用此印章的用户：</label>
              <span className="text-[11px] text-gray-500">已授权 {authorizedUserIds.length} 位</span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {(Array.isArray(allUsers) ? allUsers : []).map((user) => {
                const isAuth = authorizedUserIds.includes(user.id);
                return (
                  <button
                    type="button"
                    key={user.id}
                    onClick={() => handleToggleUserAuth(user.id)}
                    className={`flex items-center justify-between p-2 rounded-lg border text-left text-xs transition-colors ${
                      isAuth
                        ? 'border-red-300 bg-red-50 text-red-900 font-medium'
                        : 'border-gray-200 hover:bg-gray-50 text-gray-600'
                    }`}
                  >
                    <div className="flex items-center gap-1.5">
                      <span className="text-base">{user.avatar}</span>
                      <span className="truncate">{user.name}</span>
                    </div>
                    {isAuth && <Check className="w-3.5 h-3.5 text-red-600" />}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-gray-200 bg-gray-50 flex items-center justify-end gap-3">
          <button
            onClick={onClose}
            className="px-4 py-2 text-xs font-medium text-gray-700 hover:bg-gray-200 rounded-lg transition-colors"
          >
            取消
          </button>
          <button
            onClick={handleSave}
            className="px-5 py-2 text-xs font-bold text-white bg-red-600 hover:bg-red-700 rounded-lg shadow-sm transition-colors flex items-center gap-1.5"
          >
            <Check className="w-4 h-4" />
            <span>生成并保存至印章库</span>
          </button>
        </div>
      </div>
    </div>
  );
};

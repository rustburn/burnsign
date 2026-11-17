import { User, Seal, DocumentItem, AuditRecord } from '../types/index.ts';
import {
  generateRoundCompanySealSvg,
  generateOvalContractSealSvg,
  generateSquarePersonalSealSvg,
  svgToDataUrl,
} from '../utils/sealSvgGenerator.ts';
import {
  buildDefaultAdminUser,
  hashPassword,
} from '../utils/authCore.ts';

export const INITIAL_USERS: User[] = [
  buildDefaultAdminUser([
    'seal-company',
    'seal-contract',
    'seal-finance',
    'seal-legal-zhang',
    'seal-personal-li',
  ]),
  {
    id: 'user-finance',
    username: 'liyaqing',
    passwordHash: hashPassword('hc2026!fin', 'init_fin_v1'),
    status: 'active',
    name: '李雅晴',
    role: 'signer',
    title: '财务部经理',
    department: '财务资金部',
    email: 'li.yq@huachuang.com',
    phone: '139 1234 5678',
    avatar: '👩‍💼',
    authorizedSealIds: ['seal-finance', 'seal-personal-li'],
    createdAt: '2026-01-05',
  },
  {
    id: 'user-legal',
    username: 'wangzhenhua',
    passwordHash: hashPassword('hc2026!leg', 'init_leg_v1'),
    status: 'active',
    name: '王振华',
    role: 'signer',
    title: '法务合规专员',
    department: '法务风控部',
    email: 'wang.zh@huachuang.com',
    phone: '137 8765 4321',
    avatar: '👨‍⚖️',
    authorizedSealIds: ['seal-contract'],
    createdAt: '2026-01-10',
  },
  {
    id: 'user-sales',
    username: 'chenzhipeng',
    passwordHash: hashPassword('hc2026!sal', 'init_sal_v1'),
    status: 'active',
    name: '陈志鹏',
    role: 'signer',
    title: '销售总监',
    department: '大客户事业部',
    email: 'chen.zp@huachuang.com',
    phone: '136 5544 3322',
    avatar: '🧑‍💻',
    authorizedSealIds: ['seal-contract'],
    createdAt: '2026-01-15',
  },
  {
    id: 'user-audit',
    username: 'zhaofeng',
    passwordHash: hashPassword('hc2026!aud', 'init_aud_v1'),
    status: 'active',
    name: '赵风',
    role: 'auditor',
    title: '内控审计主管',
    department: '监察审计部',
    email: 'zhao.f@huachuang.com',
    phone: '135 9988 7766',
    avatar: '🧐',
    authorizedSealIds: [],
    createdAt: '2026-02-01',
  },
];

export const INITIAL_SEALS: Seal[] = [
  {
    id: 'seal-company',
    name: '企业官方公章',
    type: 'company',
    imageUrl: svgToDataUrl(generateRoundCompanySealSvg('北京华创数字科技有限公司', '1101080088921', '#d32029')),
    securityCode: '1101080088921',
    ownerOrg: '北京华创数字科技有限公司',
    isTransparent: true,
    defaultWidth: 155,
    defaultHeight: 155,
    authorizedUserIds: ['user-admin'],
    createdBy: 'user-admin',
    createdAt: '2026-01-01',
    usageCount: 28,
    status: 'active',
  },
  {
    id: 'seal-contract',
    name: '合同专用章',
    type: 'contract',
    imageUrl: svgToDataUrl(generateOvalContractSealSvg('北京华创数字科技有限公司', '合同专用章', '1101080088922', '#cf1322')),
    securityCode: '1101080088922',
    ownerOrg: '北京华创数字科技有限公司',
    isTransparent: true,
    defaultWidth: 165,
    defaultHeight: 115,
    authorizedUserIds: ['user-admin', 'user-legal', 'user-sales'],
    createdBy: 'user-admin',
    createdAt: '2026-01-02',
    usageCount: 45,
    status: 'active',
  },
  {
    id: 'seal-finance',
    name: '财务专用章',
    type: 'finance',
    imageUrl: svgToDataUrl(generateOvalContractSealSvg('北京华创数字科技有限公司', '财务专用章', '1101080088923', '#c41d7f')),
    securityCode: '1101080088923',
    ownerOrg: '北京华创数字科技有限公司',
    isTransparent: true,
    defaultWidth: 165,
    defaultHeight: 115,
    authorizedUserIds: ['user-admin', 'user-finance'],
    createdBy: 'user-admin',
    createdAt: '2026-01-03',
    usageCount: 19,
    status: 'active',
  },
  {
    id: 'seal-legal-zhang',
    name: '法定代表人印 (张建国)',
    type: 'legal',
    imageUrl: svgToDataUrl(generateSquarePersonalSealSvg('张建国', '印', '#cf1322')),
    securityCode: '1101080088924',
    ownerOrg: '北京华创数字科技有限公司',
    isTransparent: true,
    defaultWidth: 100,
    defaultHeight: 100,
    authorizedUserIds: ['user-admin'],
    createdBy: 'user-admin',
    createdAt: '2026-01-05',
    usageCount: 16,
    status: 'active',
  },
  {
    id: 'seal-personal-li',
    name: '个人私章 (李雅晴)',
    type: 'personal',
    imageUrl: svgToDataUrl(generateSquarePersonalSealSvg('李雅晴', '印', '#d32029')),
    securityCode: '1101080088925',
    ownerOrg: '北京华创数字科技有限公司',
    isTransparent: true,
    defaultWidth: 90,
    defaultHeight: 90,
    authorizedUserIds: ['user-admin', 'user-finance'],
    createdBy: 'user-admin',
    createdAt: '2026-01-08',
    usageCount: 8,
    status: 'active',
  },
];

export const INITIAL_DOCUMENTS: DocumentItem[] = [
  {
    id: 'doc-benyun',
    title: '【互联-奔云】算力技术服务协议-20250526(1).docx',
    fileName: '【互联-奔云】算力技术服务协议-20250526(1).docx',
    fileType: 'docx',
    docNumber: 'BY-COMPUTE-20250526',
    category: 'Word文档 / 算力技术服务协议',
    pageCount: 3,
    status: 'pending',
    createdAt: '2025-05-26',
    updatedAt: '2025-05-26',
    createdBy: 'user-admin',
    content: `
      <div class="word-docx-document-container docx-document-content">
        <div class="word-docx-rendered-body docx-body">
          <p class="word-contract-title"><strong>AI算力技术服务协议</strong></p>
          <p class="word-no-indent">本协议由以下双方于【2025】年【5】月【26】日签署：</p>
          <p class="word-empty-line">&nbsp;</p>

          <p class="word-no-indent"><strong>甲方：北京世纪互联宽带数据中心有限公司深圳分公司</strong></p>
          <p class="word-no-indent">注册地址：深圳市南山区软件产业基地第5栋A座601房</p>
          <p class="word-no-indent">法定代表人：杨梦楠        联系人：李小苗</p>
          <p class="word-no-indent">邮    箱：li.xiaomiao@neolink.com        电    话：13126449338</p>
          <p class="word-no-indent">统一社会信用代码：91440300682011099K</p>
          <p class="word-empty-line">&nbsp;</p>

          <p class="word-no-indent"><strong>乙方：广州奔云人工智能科技有限公司</strong></p>
          <p class="word-no-indent">注册地址：广州市越秀区东风中路300号之一20楼G3房</p>
          <p class="word-no-indent">法定代表人：黄微        联系人：黄微</p>
          <p class="word-no-indent">邮    箱：burncloud.com@gmail.com        电    话：18825086801</p>
          <p class="word-no-indent">统一社会信用代码：91440104MACFNAXF8H</p>
          <p class="word-empty-line">&nbsp;</p>

          <p class="word-no-indent"><strong>鉴于：</strong></p>
          <p>乙方拥有或经授权可以提供GPU 算力技术服务，甲乙双方在平等互利的原则上，依照相关法规，经友好协商就甲方使用乙方GPU 算力技术服务达成本协议，并共同遵守。</p>

          <h2 class="word-heading"><strong>1. 算力服务内容</strong></h2>
          <p>1.1 服务期限：本协议服务期限共计【6】个月，自【2025】年【5】月【26】日起至【2025】年【11】月【25】日止。如双方在服务期限届满前均未提出书面异议，本协议按月顺延，顺延期限最长不超过【6】个月。</p>
          <p>1.2 交付物与运行环境：乙方根据附件一《算力服务清单》向甲方交付专属GPU裸金属算力服务器集群，包括硬件基础设施、机柜电力、网络带宽及配套IT运维技术支持。</p>

          <h2 class="word-heading"><strong>2. 费用及结算方式</strong></h2>
          <p>2.1 本协议以附件一《算力服务清单》为收费标准按月度收费，每月服务费为人民币【64,000.00】元 (大写：陆万肆仟元整)。甲方应在合同签署后，于2025年5月30日前支付押金和首月服务费用。</p>
          <p>2.2 乙方收到甲方支付的服务费后5个工作日内为甲方开具等额增值税专用发票 (税率6%，服务名称为“*信息技术服务*AI算力服务”)。</p>

          <h2 class="word-heading"><strong>3. 法律效力与防伪存证</strong></h2>
          <p>3.1 本协议自双方法定代表人或授权代表签字并加盖公司公章或合同专用章之日起生效。双方认可通过可信电子签章系统加盖的带有时戳和数字指纹的电子印章具备与线下纸质盖章同等的法律约束力。</p>

          <p class="word-empty-line">&nbsp;</p>
          <p class="word-no-indent text-center text-xs text-gray-500 font-mono">（以下无正文，为协议双方盖章签署栏）</p>
          <p class="word-empty-line">&nbsp;</p>

          <table style="width: 100%; border: none; margin-top: 10px; margin-bottom: 20px;">
            <tbody>
              <tr>
                <td style="width: 50%; vertical-align: top; border: none; padding: 6px 12px;">
                  <p class="word-no-indent"><strong>甲方（盖章）：</strong></p>
                  <p class="word-no-indent">北京世纪互联宽带数据中心有限公司深圳分公司</p>
                  <p class="word-no-indent" style="margin-top: 12px;">法定代表人或授权代表 (签字)：杨梦楠</p>
                  <p class="word-no-indent">签订日期：2025 年 5 月 26 日</p>
                </td>
                <td style="width: 50%; vertical-align: top; border: none; padding: 6px 12px;">
                  <p class="word-no-indent"><strong>乙方（盖章）：</strong></p>
                  <p class="word-no-indent">广州奔云人工智能科技有限公司</p>
                  <p class="word-no-indent" style="margin-top: 12px;">法定代表人或授权代表 (签字)：黄微</p>
                  <p class="word-no-indent">签订日期：2025 年 5 月 26 日</p>
                </td>
              </tr>
            </tbody>
          </table>

          <p class="word-empty-line">&nbsp;</p>
          <hr style="margin: 24px 0; border: 0; border-top: 1px dashed #d1d5db;" />

          <p class="word-contract-title" style="margin-top: 20px;"><strong>附件一 《算力服务清单》</strong></p>
          <table class="word-table">
            <thead>
              <tr>
                <th style="width: 8%;">序号</th>
                <th style="width: 17%;">服务类型</th>
                <th style="width: 17%;">服务内容</th>
                <th style="width: 34%;">所提供的服务描述</th>
                <th style="width: 12%;">综合单价</th>
                <th style="width: 12%;">总价</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td style="text-align: center;">1</td>
                <td rowspan="2" style="text-align: center; vertical-align: middle;"><strong>裸金属算力服务</strong></td>
                <td>GPU服务器算力服务</td>
                <td>
                  <p>服务器参数：</p>
                  <p>CPU：INTEL 8480+ * 2 | 内存：64G DDR5 * 32</p>
                  <p>系统盘：960GB SATA SSD * 2 | 数据盘：7.68T NVMe SSD * 2</p>
                  <p>GPU：v8gM300 GPU模组 | 网卡：MCX75210AAS * 8</p>
                </td>
                <td style="text-align: right;">64,000 元/月/台</td>
                <td style="text-align: right; font-weight: bold;">¥384,000 元</td>
              </tr>
              <tr>
                <td style="text-align: center;">2</td>
                <td>基础运营服务</td>
                <td>机柜租用费(含电)、定期巡检、保养服务费、数据中心等配套支撑环境。</td>
                <td style="text-align: center;">/</td>
                <td style="text-align: center;">/</td>
              </tr>
              <tr style="background-color: #f9fafb;">
                <td style="text-align: center;"><strong>合同总计</strong></td>
                <td colspan="5"><strong>小写：384,000.00 元 【大写：叁拾捌万肆仟元整】</strong></td>
              </tr>
              <tr>
                <td style="text-align: center;">其他</td>
                <td colspan="5">支付方式约定：预付，押一付一。</td>
              </tr>
            </tbody>
          </table>

          <p class="word-empty-line">&nbsp;</p>
          <hr style="margin: 24px 0; border: 0; border-top: 1px dashed #d1d5db;" />

          <p class="word-contract-title" style="margin-top: 20px;"><strong>附件二 《IT运维服务等级协议 (SLA)》</strong></p>
          <h2 class="word-heading"><strong>1. 介绍与服务指标</strong></h2>
          <p>本《IT运维服务等级协议》(SLA) 详细定义了乙方为甲方提供的算力服务器及网络基础设施服务等级标准，包含可用性指标、故障响应时限及技术赔偿规则。</p>

          <table class="word-table">
            <thead>
              <tr>
                <th style="width: 20%;">事件等级</th>
                <th style="width: 35%;">影响程度定义</th>
                <th style="width: 22%;">响应时间目标</th>
                <th style="width: 23%;">恢复时间目标 (RTO)</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td style="text-align: center; color: #dc2626; font-weight: bold;">P1 (紧急)</td>
                <td>服务器宕机、GPU全部不可用或骨干网络中断</td>
                <td style="text-align: center;">&lt; 15 分钟</td>
                <td style="text-align: center;">&lt; 2 小时</td>
              </tr>
              <tr>
                <td style="text-align: center; color: #ea580c; font-weight: bold;">P2 (严重)</td>
                <td>单张GPU异常、部分磁盘降级或网络延迟偏高</td>
                <td style="text-align: center;">&lt; 30 分钟</td>
                <td style="text-align: center;">&lt; 4 小时</td>
              </tr>
              <tr>
                <td style="text-align: center; color: #4b5563; font-weight: bold;">P3 (一般)</td>
                <td>配置咨询、日常日志查询及非核心监控维护</td>
                <td style="text-align: center;">&lt; 2 小时</td>
                <td style="text-align: center;">&lt; 1 个工作日</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    `,
    stamps: [],
  },
  {
    id: 'doc-001',
    title: '2026年度智能云平台软件定制开发合同.docx',
    fileName: '2026年度智能云平台软件定制开发合同.docx',
    fileType: 'docx',
    docNumber: 'HC-DEV-2026-0319',
    category: 'Word文档 / 技术服务合同',
    pageCount: 1,
    status: 'pending',
    createdAt: '2026-11-05',
    updatedAt: '2026-11-08',
    createdBy: 'user-sales',
    content: `
      <div class="word-docx-document-container docx-document-content">
        <div class="word-docx-rendered-body docx-body">
          <p class="word-contract-title"><strong>智能云平台定制开发与技术服务协议</strong></p>
          <p class="word-contract-subtitle">合同编号：HC-DEV-2026-0319    签订地点：北京市海淀区中关村软件园</p>

          <p class="word-no-indent"><strong>甲方（委托方）：未来数字动力智能科技（上海）有限公司</strong></p>
          <p class="word-no-indent">统一社会信用代码：91310000MA1FL8888X</p>
          <p class="word-no-indent">法定代表人：张志远        联系电话：021-68889900</p>
          <p class="word-no-indent">注册地址：上海市浦东新区张江高科技园区科苑路88号</p>
          <p class="word-empty-line">&nbsp;</p>

          <p class="word-no-indent"><strong>乙方（开发方）：北京华创数字科技有限公司</strong></p>
          <p class="word-no-indent">统一社会信用代码：91110108MA00998877</p>
          <p class="word-no-indent">法定代表人：张建国        联系电话：010-88009922</p>
          <p class="word-no-indent">注册地址：北京市海淀区中关村软件园二期信息路12号</p>
          <p class="word-empty-line">&nbsp;</p>

          <p class="word-no-indent"><strong>鉴于：</strong></p>
          <p>甲方委托乙方开发“下一代多租户智能电子签章与数字资产流转中台系统”，包含PC端管理控制台、手机H5/小程序移动签署端、印章生命周期安全加密芯片SDK接口等全套交付物。双方在平等自愿、互利共赢原则上，依照相关法律法规，经友好协商订立本协议并共同遵守。</p>

          <h2 class="word-heading"><strong>第一条 项目内容及开发目标</strong></h2>
          <p>乙方负责为甲方定制开发企业级智能印章与电子合同签署存证中台。系统须满足国家密码管理局商用密码安全性评估标准，支持高并发安全加密签名验签、全生命周期印章权限审计、PDF/DOCX高保真压印与区块链存证溯源。</p>

          <h2 class="word-heading"><strong>第二条 交付里程碑与款项支付计划</strong></h2>
          <table class="word-table">
            <thead>
              <tr>
                <th style="width: 15%;">阶段编号</th>
                <th style="width: 45%;">开发交付内容</th>
                <th style="width: 20%;">工期计划</th>
                <th style="width: 20%;">支付比例 / 金额</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td style="text-align: center;" class="font-mono">Stage-01</td>
                <td>系统架构设计、电子签章算法与UI原型确认</td>
                <td style="text-align: center;">合同生效后15日</td>
                <td style="text-align: right;" class="font-medium">40% (¥512,000.00)</td>
              </tr>
              <tr>
                <td style="text-align: center;" class="font-mono">Stage-02</td>
                <td>核心业务中台、印章权限管理及移动签署端上线</td>
                <td style="text-align: center;">合同生效后45日</td>
                <td style="text-align: right;" class="font-medium">40% (¥512,000.00)</td>
              </tr>
              <tr>
                <td style="text-align: center;" class="font-mono">Stage-03</td>
                <td>全面验收通过、交付存证接口并提供质保服务</td>
                <td style="text-align: center;">系统验收合格之日</td>
                <td style="text-align: right;" class="font-medium">20% (¥256,000.00)</td>
              </tr>
            </tbody>
          </table>

          <h2 class="word-heading"><strong>第三条 法律效力与防篡改存证声明</strong></h2>
          <p>本合同根据《中华人民共和国民法典》及《中华人民共和国电子签名法》制定。双方在此确认，通过本电子签约中台完成的带有时戳与防伪数字指纹的电子签署，具备与线下纸质盖章同等的法律约束力。</p>
          <p>任何一方未经对方书面许可，不得泄露本协议涉及的技术方案、商业机密及接口密钥等敏感信息。</p>

          <p class="word-empty-line">&nbsp;</p>
          <p class="word-no-indent text-center text-xs text-gray-500 font-mono">（以下无正文，为协议双方盖章签署栏）</p>
          <p class="word-empty-line">&nbsp;</p>

          <p class="word-signature-line">甲方（盖章）：未来数字动力智能科技（上海）有限公司          乙方（盖章）：北京华创数字科技有限公司</p>
          <p class="word-signature-line">法定代表人或授权代表（签字）：_______________               法定代表人或授权代表（签字）：_______________</p>
          <p class="word-signature-line">签订日期：2026 年 11 月 09 日                               签订日期：      年    月    日</p>
        </div>
      </div>
    `,
    stamps: [],
  },
  {
    id: 'doc-002',
    title: '企业保密及知识产权归属协议书 (NDA).pdf',
    fileName: '企业保密及知识产权归属协议书 (NDA).pdf',
    fileType: 'pdf',
    docNumber: 'HC-NDA-2026-088',
    category: 'PDF文档 / 人事保密协议',
    pageCount: 1,
    status: 'pending',
    createdAt: '2026-11-06',
    updatedAt: '2026-11-07',
    createdBy: 'user-legal',
    content: `
      <div class="space-y-6 text-gray-800 leading-relaxed font-serif text-[15px]">
        <div class="text-center border-b pb-4 border-gray-300">
          <h1 class="text-2xl font-bold tracking-wider text-gray-900 mb-2">核心技术商业秘密保密与竞业限制协议</h1>
          <p class="text-xs text-gray-500 font-mono">编号：HC-NDA-2026-088 | 归档级别：绝密</p>
        </div>

        <div class="p-3 bg-amber-50 rounded border border-amber-200 text-xs text-amber-900">
          提示：本协议涉及公司核心算法与核心知识产权保护，必须由公司法务专员/人事加盖公章与员工手写签名。
        </div>

        <div class="space-y-3">
          <h2 class="font-bold text-base text-gray-900">第一条 保密范围与保密义务</h2>
          <p class="text-justify indent-8">
            乙方（聘用人员/合作方）对在职或服务期间获悉的甲方一切商业秘密、技术秘密（包括但不限于源代码、系统架构方案、加密算法、核心客户名单及商务底价）承担永久且不可撤销的保密义务。
          </p>
        </div>

        <div class="space-y-3">
          <h2 class="font-bold text-base text-gray-900">第二条 违约赔偿</h2>
          <p class="text-justify indent-8">
            若任何一方违反本协议规定泄露秘密，除应立即停止侵权行为外，应向守约方支付违约金人民币伍拾万元整，并承担由此产生的司法公证费与诉讼代理费。
          </p>
        </div>

        <div class="pt-8 mt-8 border-t-2 border-dashed border-gray-300 grid grid-cols-2 gap-8">
          <div class="p-4 rounded-lg bg-gray-50 relative min-h-[150px] border border-gray-200">
            <p class="font-bold text-gray-900 mb-1">用人单位（盖章）：</p>
            <p class="text-xs text-gray-600">北京华创数字科技有限公司</p>
            <p class="text-xs text-gray-400 mt-6">经办人：王振华</p>
          </div>
          <div class="p-4 rounded-lg bg-gray-50 relative min-h-[150px] border border-gray-200">
            <p class="font-bold text-gray-900 mb-1">受约人（签名捺印）：</p>
            <p class="text-xs text-gray-600">张海峰 (身份证: 11010519920312****)</p>
            <p class="text-xs text-gray-400 mt-6">签署日期：2026年11月09日</p>
          </div>
        </div>
      </div>
    `,
    stamps: [],
  },
  {
    id: 'doc-003',
    title: '企业大宗服务器硬件设备采购订货单.docx',
    fileName: '企业大宗服务器硬件设备采购订货单.docx',
    fileType: 'docx',
    docNumber: 'HC-PO-2026-1102',
    category: 'Word文档 / 财务采购单',
    pageCount: 1,
    status: 'draft',
    createdAt: '2026-11-08',
    updatedAt: '2026-11-08',
    createdBy: 'user-finance',
    content: `
      <div class="word-docx-document-container docx-document-content">
        <div class="word-docx-rendered-body docx-body">
          <p class="word-contract-title"><strong>企业大宗服务器硬件设备采购订货单</strong></p>
          <p class="word-contract-subtitle">采购批号：HC-PO-2026-1102    申请部门：基础架构运维部</p>

          <p class="word-no-indent"><strong>采购方（甲方）：北京华创数字科技有限公司</strong></p>
          <p class="word-no-indent">送货地址：北京市海淀区中关村软件园二期信息路12号智能计算中心</p>
          <p class="word-no-indent">验收联系人：周亮        联系电话：010-88009966</p>
          <p class="word-empty-line">&nbsp;</p>

          <p class="word-no-indent"><strong>供货方（乙方）：超聚变数字算力设备制造（北京）有限公司</strong></p>
          <p class="word-no-indent">统一社会信用代码：91110108MA99881122</p>
          <p class="word-no-indent">发货仓库：北京市顺义区天竺综合保税区保税物流园C栋</p>
          <p class="word-empty-line">&nbsp;</p>

          <table class="word-table">
            <thead>
              <tr>
                <th style="width: 28%;">品名</th>
                <th style="width: 32%;">规格型号</th>
                <th style="width: 12%;">数量</th>
                <th style="width: 14%;">含税单价</th>
                <th style="width: 14%;">合计 (元)</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>高性能 GPU 计算节点</td>
                <td class="font-mono text-xs">8卡 NV-H100 80G / 2TB内存</td>
                <td style="text-align: center;">2 台</td>
                <td style="text-align: right;" class="font-mono">¥280,000</td>
                <td style="text-align: right;" class="font-mono font-medium">¥560,000</td>
              </tr>
              <tr>
                <td>高速全闪存储阵列</td>
                <td class="font-mono text-xs">NVMe-oF 100TB 高可用</td>
                <td style="text-align: center;">1 套</td>
                <td style="text-align: right;" class="font-mono">¥140,000</td>
                <td style="text-align: right;" class="font-mono font-medium">¥140,000</td>
              </tr>
              <tr style="background-color: #f9fafb;">
                <td colspan="4" style="text-align: right; font-weight: bold;">采购总金额（含13%增值税）：</td>
                <td style="text-align: right; font-weight: bold; color: #b91c1c;" class="font-mono">¥700,000.00</td>
              </tr>
            </tbody>
          </table>

          <p class="word-empty-line">&nbsp;</p>
          <p class="word-no-indent text-center text-xs text-gray-500 font-mono">（以下为采购审批与财务审核签署栏）</p>
          <p class="word-empty-line">&nbsp;</p>

          <p class="word-signature-line">采购申请人（签字）：周亮                                   采购部门主管（签字）：郭海明</p>
          <p class="word-signature-line">财务审核（加盖财务专用章）：_________________               审批日期：2026 年 11 月 08 日</p>
        </div>
      </div>
    `,
    stamps: [],
  },
];

export const INITIAL_AUDIT_LOGS: AuditRecord[] = [
  {
    id: 'audit-001',
    docId: 'doc-001',
    docTitle: '2026年度智能云平台软件定制开发合同',
    action: 'create',
    operatorId: 'user-sales',
    operatorName: '陈志鹏',
    details: '创建了合同草案并提交审批',
    timestamp: '2026-11-05 14:22:10',
    ipAddress: '124.64.18.23',
    deviceInfo: 'MacOS / Chrome 124',
    hash: '8f7a9d01e4c2b53a',
  },
  {
    id: 'audit-002',
    docId: 'doc-001',
    docTitle: '2026年度智能云平台软件定制开发合同',
    action: 'authorize_user',
    operatorId: 'user-admin',
    operatorName: '张建国 (管理员)',
    details: '授予陈志鹏、王振华使用【合同专用章】权限',
    timestamp: '2026-11-06 09:15:00',
    ipAddress: '114.242.25.10',
    deviceInfo: 'Windows 11 / Edge 122',
    hash: '6a3b8c2d1e0f9a8b',
  },
];

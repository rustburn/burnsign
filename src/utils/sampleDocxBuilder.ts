import JSZip from 'jszip';
import { arrayBufferToBase64 } from './binaryUtils.ts';

// Fixed timestamp guarantees identical OpenXML ZIP bytes and SHA-256 cache keys across reloads/sessions.
const DETERMINISTIC_DOCX_DATE = new Date(Date.UTC(2025, 4, 26, 0, 0, 0));

let benyunDocxPromise: Promise<string> | null = null;
let standardCloudDocxPromise: Promise<string> | null = null;

/**
 * Builds an authentic OpenXML (.docx) binary for the Benyun AI Compute Service Agreement
 */
export function buildBenyunComputeAgreementDocx(): Promise<string> {
  if (!benyunDocxPromise) {
    benyunDocxPromise = buildBenyunComputeAgreementDocxUncached();
  }
  return benyunDocxPromise;
}

async function buildBenyunComputeAgreementDocxUncached(): Promise<string> {
  const zip = new JSZip();
  const addZipFile = (filePath: string, data: string) =>
    zip.file(filePath, data, { date: DETERMINISTIC_DOCX_DATE, createFolders: false });

  // 1. [Content_Types].xml
  addZipFile(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
</Types>`
  );

  // 2. _rels/.rels
  addZipFile(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`
  );

  // 3. word/_rels/document.xml.rels
  addZipFile(
    'word/_rels/document.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`
  );

  // 4. word/styles.xml - Authentic Microsoft Word Chinese Contract Typography (五号 10.5pt / 小四 12pt / 小二 18pt)
  addZipFile(
    'word/styles.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:docDefaults>
    <w:rPrDefault>
      <w:rPr>
        <w:rFonts w:ascii="Calibri" w:eastAsia="SimSun" w:hAnsi="Calibri" w:cs="SimSun"/>
        <w:sz w:val="21"/>
        <w:szCs w:val="21"/>
        <w:color w:val="111827"/>
      </w:rPr>
    </w:rPrDefault>
    <w:pPrDefault>
      <w:pPr>
        <w:spacing w:line="280" w:lineRule="auto" w:before="0" w:after="40"/>
      </w:pPr>
    </w:pPrDefault>
  </w:docDefaults>
  <w:style w:type="paragraph" w:styleId="ContractTitle">
    <w:name w:val="Contract Title"/>
    <w:pPr>
      <w:jc w:val="center"/>
      <w:spacing w:before="120" w:after="200"/>
    </w:pPr>
    <w:rPr>
      <w:b/>
      <w:sz w:val="36"/>
      <w:color w:val="111827"/>
    </w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="ArticleHeading">
    <w:name w:val="Article Heading"/>
    <w:pPr>
      <w:spacing w:before="140" w:after="40"/>
    </w:pPr>
    <w:rPr>
      <w:b/>
      <w:sz w:val="24"/>
      <w:color w:val="111827"/>
    </w:rPr>
  </w:style>
</w:styles>`
  );

  // 5. word/document.xml - Authentic 3-Page Chinese Contract with Tables & Signatures
  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <!-- Document Title -->
    <w:p>
      <w:pPr><w:pStyle w:val="ContractTitle"/></w:pPr>
      <w:r><w:t>AI算力技术服务协议</w:t></w:r>
    </w:p>

    <!-- Preamble Date -->
    <w:p>
      <w:pPr><w:spacing w:after="80"/></w:pPr>
      <w:r><w:t>本协议由以下双方于【2025】年【5】月【26】日签署：</w:t></w:r>
    </w:p>

    <!-- Party A -->
    <w:p>
      <w:pPr><w:spacing w:after="20"/></w:pPr>
      <w:r><w:rPr><w:b/></w:rPr><w:t>甲方：北京世纪互联宽带数据中心有限公司深圳分公司</w:t></w:r>
    </w:p>
    <w:p><w:pPr><w:spacing w:after="20"/></w:pPr><w:r><w:t>注册地址：深圳市南山区软件产业基地第5栋A座601房</w:t></w:r></w:p>
    <w:p><w:pPr><w:spacing w:after="20"/></w:pPr><w:r><w:t>法定代表人：杨梦楠        联系人：李小苗</w:t></w:r></w:p>
    <w:p><w:pPr><w:spacing w:after="20"/></w:pPr><w:r><w:t>邮    箱：li.xiaomiao@neolink.com        电    话：13126449338</w:t></w:r></w:p>
    <w:p><w:pPr><w:spacing w:after="60"/></w:pPr><w:r><w:t>统一社会信用代码：91440300682011099K</w:t></w:r></w:p>

    <!-- Party B -->
    <w:p>
      <w:pPr><w:spacing w:after="20"/></w:pPr>
      <w:r><w:rPr><w:b/></w:rPr><w:t>乙方：广州奔云人工智能科技有限公司</w:t></w:r>
    </w:p>
    <w:p><w:pPr><w:spacing w:after="20"/></w:pPr><w:r><w:t>注册地址：广州市越秀区东风中路300号之一20楼G3房</w:t></w:r></w:p>
    <w:p><w:pPr><w:spacing w:after="20"/></w:pPr><w:r><w:t>法定代表人：黄微        联系人：黄微</w:t></w:r></w:p>
    <w:p><w:pPr><w:spacing w:after="20"/></w:pPr><w:r><w:t>邮    箱：burncloud.com@gmail.com        电    话：18825086801</w:t></w:r></w:p>
    <w:p><w:pPr><w:spacing w:after="80"/></w:pPr><w:r><w:t>统一社会信用代码：91440104MACFNAXF8H</w:t></w:r></w:p>

    <!-- Recitals -->
    <w:p><w:pPr><w:spacing w:after="20"/></w:pPr><w:r><w:rPr><w:b/></w:rPr><w:t>鉴于：</w:t></w:r></w:p>
    <w:p>
      <w:pPr><w:ind w:firstLine="420"/><w:spacing w:after="60"/></w:pPr>
      <w:r><w:t>乙方拥有或经授权可以提供GPU 算力技术服务，甲乙双方在平等互利的原则上，依照相关法规，经友好协商就甲方使用乙方GPU 算力技术服务达成本协议，并共同遵守。</w:t></w:r>
    </w:p>

    <!-- Article 1 -->
    <w:p>
      <w:pPr><w:pStyle w:val="ArticleHeading"/></w:pPr>
      <w:r><w:t>1. 算力服务内容</w:t></w:r>
    </w:p>
    <w:p>
      <w:pPr><w:ind w:firstLine="420"/><w:spacing w:after="40"/></w:pPr>
      <w:r><w:t>1.1 服务期限：本协议服务期限共计【6】个月，自【2025】年【5】月【26】日起至【2025】年【11】月【25】日止。如双方在服务期限届满前均未提出书面异议，本协议按月顺延，顺延期限最长不超过【6】个月。</w:t></w:r>
    </w:p>
    <w:p>
      <w:pPr><w:ind w:firstLine="420"/><w:spacing w:after="60"/></w:pPr>
      <w:r><w:t>1.2 交付物与运行环境：乙方根据附件一《算力服务清单》向甲方交付专属GPU裸金属算力服务器集群，包括硬件基础设施、机柜电力、网络带宽及配套IT运维技术支持。</w:t></w:r>
    </w:p>

    <!-- Article 2 -->
    <w:p>
      <w:pPr><w:pStyle w:val="ArticleHeading"/></w:pPr>
      <w:r><w:t>2. 费用及结算方式</w:t></w:r>
    </w:p>
    <w:p>
      <w:pPr><w:ind w:firstLine="420"/><w:spacing w:after="40"/></w:pPr>
      <w:r><w:t>2.1 本协议以附件一《算力服务清单》为收费标准按月度收费，每月服务费为人民币【64,000.00】元 (大写：陆万肆仟元整)。甲方应在合同签署后，于2025年5月30日前支付押金和首月服务费用。</w:t></w:r>
    </w:p>
    <w:p>
      <w:pPr><w:ind w:firstLine="420"/><w:spacing w:after="60"/></w:pPr>
      <w:r><w:t>2.2 乙方收到甲方支付的服务费后5个工作日内为甲方开具等额增值税专用发票 (税率6%，服务名称为“*信息技术服务*AI算力服务”)。</w:t></w:r>
    </w:p>

    <!-- Article 3 -->
    <w:p>
      <w:pPr><w:pStyle w:val="ArticleHeading"/></w:pPr>
      <w:r><w:t>3. 法律效力与防伪存证</w:t></w:r>
    </w:p>
    <w:p>
      <w:pPr><w:ind w:firstLine="420"/><w:spacing w:after="80"/></w:pPr>
      <w:r><w:t>3.1 本协议自双方法定代表人或授权代表签字并加盖公司公章或合同专用章之日起生效。双方认可通过可信电子签章系统加盖的带有时戳和数字指纹的电子印章具备与线下纸质盖章同等的法律约束力。</w:t></w:r>
    </w:p>

    <!-- Signature Block: 2-column side-by-side borderless table -->
    <w:p>
      <w:pPr><w:spacing w:before="120" w:after="60"/><w:jc w:val="center"/></w:pPr>
      <w:r><w:rPr><w:color w:val="6B7280"/><w:sz w:val="18"/></w:rPr><w:t>（以下无正文，为协议双方盖章签署栏）</w:t></w:r>
    </w:p>

    <w:tbl>
      <w:tblPr>
        <w:tblW w:w="8300" w:type="dxa"/>
        <w:tblBorders>
          <w:top w:val="none" w:sz="0" w:space="0" w:color="auto"/>
          <w:left w:val="none" w:sz="0" w:space="0" w:color="auto"/>
          <w:bottom w:val="none" w:sz="0" w:space="0" w:color="auto"/>
          <w:right w:val="none" w:sz="0" w:space="0" w:color="auto"/>
          <w:insideH w:val="none" w:sz="0" w:space="0" w:color="auto"/>
          <w:insideV w:val="none" w:sz="0" w:space="0" w:color="auto"/>
        </w:tblBorders>
        <w:tblCellMar>
          <w:top w:w="60" w:type="dxa"/>
          <w:left w:w="80" w:type="dxa"/>
          <w:bottom w:w="60" w:type="dxa"/>
          <w:right w:w="80" w:type="dxa"/>
        </w:tblCellMar>
      </w:tblPr>
      <w:tblGrid>
        <w:gridCol w:w="4150"/>
        <w:gridCol w:w="4150"/>
      </w:tblGrid>
      <w:tr>
        <w:tc>
          <w:p><w:pPr><w:spacing w:after="30"/></w:pPr><w:r><w:rPr><w:b/></w:rPr><w:t>甲方（盖章）：</w:t></w:r></w:p>
          <w:p><w:pPr><w:spacing w:after="50"/></w:pPr><w:r><w:t>北京世纪互联宽带数据中心有限公司深圳分公司</w:t></w:r></w:p>
          <w:p><w:pPr><w:spacing w:after="40"/></w:pPr><w:r><w:t>法定代表人或授权代表 (签字)：杨梦楠</w:t></w:r></w:p>
          <w:p><w:pPr><w:spacing w:after="40"/></w:pPr><w:r><w:t>签订日期：2025 年 5 月 26 日</w:t></w:r></w:p>
        </w:tc>
        <w:tc>
          <w:p><w:pPr><w:spacing w:after="30"/></w:pPr><w:r><w:rPr><w:b/></w:rPr><w:t>乙方（盖章）：</w:t></w:r></w:p>
          <w:p><w:pPr><w:spacing w:after="50"/></w:pPr><w:r><w:t>广州奔云人工智能科技有限公司</w:t></w:r></w:p>
          <w:p><w:pPr><w:spacing w:after="40"/></w:pPr><w:r><w:t>法定代表人或授权代表 (签字)：黄微</w:t></w:r></w:p>
          <w:p><w:pPr><w:spacing w:after="40"/></w:pPr><w:r><w:t>签订日期：2025 年 5 月 26 日</w:t></w:r></w:p>
        </w:tc>
      </w:tr>
    </w:tbl>

    <!-- Page Break Before Annex 1 -->
    <w:p><w:r><w:br w:type="page"/></w:r></w:p>

    <!-- Annex 1: Pricing Schedule -->
    <w:p>
      <w:pPr><w:pStyle w:val="ContractTitle"/></w:pPr>
      <w:r><w:t>附件一 《算力服务清单》</w:t></w:r>
    </w:p>

    <!-- Annex 1 Table -->
    <w:tbl>
      <w:tblPr>
        <w:tblW w:w="8300" w:type="dxa"/>
        <w:tblBorders>
          <w:top w:val="single" w:sz="6" w:space="0" w:color="374151"/>
          <w:left w:val="single" w:sz="6" w:space="0" w:color="374151"/>
          <w:bottom w:val="single" w:sz="6" w:space="0" w:color="374151"/>
          <w:right w:val="single" w:sz="6" w:space="0" w:color="374151"/>
          <w:insideH w:val="single" w:sz="4" w:space="0" w:color="4B5563"/>
          <w:insideV w:val="single" w:sz="4" w:space="0" w:color="4B5563"/>
        </w:tblBorders>
        <w:tblCellMar>
          <w:top w:w="100" w:type="dxa"/>
          <w:left w:w="120" w:type="dxa"/>
          <w:bottom w:w="100" w:type="dxa"/>
          <w:right w:w="120" w:type="dxa"/>
        </w:tblCellMar>
      </w:tblPr>
      <w:tblGrid>
        <w:gridCol w:w="700"/>
        <w:gridCol w:w="1400"/>
        <w:gridCol w:w="1500"/>
        <w:gridCol w:w="2700"/>
        <w:gridCol w:w="1000"/>
        <w:gridCol w:w="1000"/>
      </w:tblGrid>

      <!-- Row 1: Header -->
      <w:tr>
        <w:tc><w:tcPr><w:shd w:val="clear" w:color="auto" w:fill="F3F4F6"/><w:vAlign w:val="center"/></w:tcPr><w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:rPr><w:b/></w:rPr><w:t>序号</w:t></w:r></w:p></w:tc>
        <w:tc><w:tcPr><w:shd w:val="clear" w:color="auto" w:fill="F3F4F6"/><w:vAlign w:val="center"/></w:tcPr><w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:rPr><w:b/></w:rPr><w:t>服务类型</w:t></w:r></w:p></w:tc>
        <w:tc><w:tcPr><w:shd w:val="clear" w:color="auto" w:fill="F3F4F6"/><w:vAlign w:val="center"/></w:tcPr><w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:rPr><w:b/></w:rPr><w:t>服务内容</w:t></w:r></w:p></w:tc>
        <w:tc><w:tcPr><w:shd w:val="clear" w:color="auto" w:fill="F3F4F6"/><w:vAlign w:val="center"/></w:tcPr><w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:rPr><w:b/></w:rPr><w:t>所提供的服务描述</w:t></w:r></w:p></w:tc>
        <w:tc><w:tcPr><w:shd w:val="clear" w:color="auto" w:fill="F3F4F6"/><w:vAlign w:val="center"/></w:tcPr><w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:rPr><w:b/></w:rPr><w:t>综合单价</w:t></w:r></w:p></w:tc>
        <w:tc><w:tcPr><w:shd w:val="clear" w:color="auto" w:fill="F3F4F6"/><w:vAlign w:val="center"/></w:tcPr><w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:rPr><w:b/></w:rPr><w:t>总价</w:t></w:r></w:p></w:tc>
      </w:tr>

      <!-- Row 2: GPU Server -->
      <w:tr>
        <w:tc><w:tcPr><w:vAlign w:val="center"/></w:tcPr><w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:t>1</w:t></w:r></w:p></w:tc>
        <w:tc><w:tcPr><w:vMerge w:val="restart"/><w:vAlign w:val="center"/></w:tcPr><w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:rPr><w:b/></w:rPr><w:t>裸金属算力服务</w:t></w:r></w:p></w:tc>
        <w:tc><w:tcPr><w:vAlign w:val="center"/></w:tcPr><w:p><w:r><w:t>GPU服务器算力服务</w:t></w:r></w:p></w:tc>
        <w:tc>
          <w:p><w:r><w:t>服务器参数：</w:t></w:r></w:p>
          <w:p><w:r><w:t>CPU：INTEL 8480+ * 2</w:t></w:r></w:p>
          <w:p><w:r><w:t>内存：64G DDR5 * 32</w:t></w:r></w:p>
          <w:p><w:r><w:t>系统盘：960GB SATA SSD * 2</w:t></w:r></w:p>
          <w:p><w:r><w:t>数据盘：7.68T NVMe SSD * 2</w:t></w:r></w:p>
          <w:p><w:r><w:t>GPU：v8gM300 GPU模组</w:t></w:r></w:p>
          <w:p><w:r><w:t>网卡：MCX75210AAS * 8 + 25GE光口 * 1</w:t></w:r></w:p>
        </w:tc>
        <w:tc><w:tcPr><w:vAlign w:val="center"/></w:tcPr><w:p><w:pPr><w:jc w:val="right"/></w:pPr><w:r><w:t>64,000 元/月/台 (含税6%)</w:t></w:r></w:p></w:tc>
        <w:tc><w:tcPr><w:vAlign w:val="center"/></w:tcPr><w:p><w:pPr><w:jc w:val="right"/></w:pPr><w:r><w:rPr><w:b/></w:rPr><w:t>¥384,000 元 (共计6个月)</w:t></w:r></w:p></w:tc>
      </w:tr>

      <!-- Row 3: Operation -->
      <w:tr>
        <w:tc><w:tcPr><w:vAlign w:val="center"/></w:tcPr><w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:t>2</w:t></w:r></w:p></w:tc>
        <w:tc><w:tcPr><w:vMerge/><w:vAlign w:val="center"/></w:tcPr><w:p><w:r><w:t></w:t></w:r></w:p></w:tc>
        <w:tc><w:tcPr><w:vAlign w:val="center"/></w:tcPr><w:p><w:r><w:t>基础运营服务</w:t></w:r></w:p></w:tc>
        <w:tc><w:tcPr><w:vAlign w:val="center"/></w:tcPr><w:p><w:r><w:t>机柜租用费(含电)、定期巡检、保养服务费、数据中心等配套支撑环境。</w:t></w:r></w:p></w:tc>
        <w:tc><w:tcPr><w:vAlign w:val="center"/></w:tcPr><w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:t>/</w:t></w:r></w:p></w:tc>
        <w:tc><w:tcPr><w:vAlign w:val="center"/></w:tcPr><w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:t>/</w:t></w:r></w:p></w:tc>
      </w:tr>

      <!-- Row 4: Total -->
      <w:tr>
        <w:tc><w:tcPr><w:vAlign w:val="center"/></w:tcPr><w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:rPr><w:b/></w:rPr><w:t>合同总计</w:t></w:r></w:p></w:tc>
        <w:tc><w:tcPr><w:gridSpan w:val="5"/><w:vAlign w:val="center"/></w:tcPr><w:p><w:r><w:rPr><w:b/></w:rPr><w:t>小写：384,000.00 元 【大写：叁拾捌万肆仟元整】</w:t></w:r></w:p></w:tc>
      </w:tr>

      <!-- Row 5: Payment Term -->
      <w:tr>
        <w:tc><w:tcPr><w:vAlign w:val="center"/></w:tcPr><w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:t>其他</w:t></w:r></w:p></w:tc>
        <w:tc><w:tcPr><w:gridSpan w:val="5"/><w:vAlign w:val="center"/></w:tcPr><w:p><w:r><w:t>支付方式约定：预付，押一付一。</w:t></w:r></w:p></w:tc>
      </w:tr>
    </w:tbl>

    <!-- Page Break Before Annex 2 -->
    <w:p><w:r><w:br w:type="page"/></w:r></w:p>

    <!-- Annex 2: SLA -->
    <w:p>
      <w:pPr><w:pStyle w:val="ContractTitle"/></w:pPr>
      <w:r><w:t>附件二 《IT运维服务等级协议 (SLA)》</w:t></w:r>
    </w:p>
    <w:p>
      <w:pPr><w:pStyle w:val="ArticleHeading"/></w:pPr>
      <w:r><w:t>1. 介绍与服务指标</w:t></w:r>
    </w:p>
    <w:p>
      <w:pPr><w:ind w:firstLine="420"/><w:spacing w:after="80"/></w:pPr>
      <w:r><w:t>本《IT运维服务等级协议》(SLA) 详细定义了乙方为甲方提供的算力服务器及网络基础设施服务等级标准，包含可用性指标、故障响应时限及技术赔偿规则。</w:t></w:r>
    </w:p>

    <!-- SLA Levels Table -->
    <w:tbl>
      <w:tblPr>
        <w:tblW w:w="8300" w:type="dxa"/>
        <w:tblBorders>
          <w:top w:val="single" w:sz="6" w:space="0" w:color="374151"/>
          <w:left w:val="single" w:sz="6" w:space="0" w:color="374151"/>
          <w:bottom w:val="single" w:sz="6" w:space="0" w:color="374151"/>
          <w:right w:val="single" w:sz="6" w:space="0" w:color="374151"/>
          <w:insideH w:val="single" w:sz="4" w:space="0" w:color="4B5563"/>
          <w:insideV w:val="single" w:sz="4" w:space="0" w:color="4B5563"/>
        </w:tblBorders>
        <w:tblCellMar>
          <w:top w:w="100" w:type="dxa"/>
          <w:left w:w="120" w:type="dxa"/>
          <w:bottom w:w="100" w:type="dxa"/>
          <w:right w:w="120" w:type="dxa"/>
        </w:tblCellMar>
      </w:tblPr>
      <w:tblGrid>
        <w:gridCol w:w="1500"/>
        <w:gridCol w:w="3200"/>
        <w:gridCol w:w="1800"/>
        <w:gridCol w:w="1800"/>
      </w:tblGrid>
      <w:tr>
        <w:tc><w:tcPr><w:shd w:val="clear" w:color="auto" w:fill="F3F4F6"/><w:vAlign w:val="center"/></w:tcPr><w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:rPr><w:b/></w:rPr><w:t>事件等级</w:t></w:r></w:p></w:tc>
        <w:tc><w:tcPr><w:shd w:val="clear" w:color="auto" w:fill="F3F4F6"/><w:vAlign w:val="center"/></w:tcPr><w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:rPr><w:b/></w:rPr><w:t>影响程度定义</w:t></w:r></w:p></w:tc>
        <w:tc><w:tcPr><w:shd w:val="clear" w:color="auto" w:fill="F3F4F6"/><w:vAlign w:val="center"/></w:tcPr><w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:rPr><w:b/></w:rPr><w:t>响应时间目标</w:t></w:r></w:p></w:tc>
        <w:tc><w:tcPr><w:shd w:val="clear" w:color="auto" w:fill="F3F4F6"/><w:vAlign w:val="center"/></w:tcPr><w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:rPr><w:b/></w:rPr><w:t>恢复时间目标 (RTO)</w:t></w:r></w:p></w:tc>
      </w:tr>
      <w:tr>
        <w:tc><w:tcPr><w:vAlign w:val="center"/></w:tcPr><w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:rPr><w:b/></w:rPr><w:t>P1 (紧急)</w:t></w:r></w:p></w:tc>
        <w:tc><w:tcPr><w:vAlign w:val="center"/></w:tcPr><w:p><w:r><w:t>服务器宕机、GPU全部不可用或骨干网络中断</w:t></w:r></w:p></w:tc>
        <w:tc><w:tcPr><w:vAlign w:val="center"/></w:tcPr><w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:t>&lt; 15 分钟</w:t></w:r></w:p></w:tc>
        <w:tc><w:tcPr><w:vAlign w:val="center"/></w:tcPr><w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:t>&lt; 2 小时</w:t></w:r></w:p></w:tc>
      </w:tr>
      <w:tr>
        <w:tc><w:tcPr><w:vAlign w:val="center"/></w:tcPr><w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:rPr><w:b/></w:rPr><w:t>P2 (严重)</w:t></w:r></w:p></w:tc>
        <w:tc><w:tcPr><w:vAlign w:val="center"/></w:tcPr><w:p><w:r><w:t>单张GPU异常、部分磁盘降级或网络延迟偏高</w:t></w:r></w:p></w:tc>
        <w:tc><w:tcPr><w:vAlign w:val="center"/></w:tcPr><w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:t>&lt; 30 分钟</w:t></w:r></w:p></w:tc>
        <w:tc><w:tcPr><w:vAlign w:val="center"/></w:tcPr><w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:t>&lt; 4 小时</w:t></w:r></w:p></w:tc>
      </w:tr>
      <w:tr>
        <w:tc><w:tcPr><w:vAlign w:val="center"/></w:tcPr><w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:rPr><w:b/></w:rPr><w:t>P3 (一般)</w:t></w:r></w:p></w:tc>
        <w:tc><w:tcPr><w:vAlign w:val="center"/></w:tcPr><w:p><w:r><w:t>配置咨询、日常日志查询及非核心监控维护</w:t></w:r></w:p></w:tc>
        <w:tc><w:tcPr><w:vAlign w:val="center"/></w:tcPr><w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:t>&lt; 2 小时</w:t></w:r></w:p></w:tc>
        <w:tc><w:tcPr><w:vAlign w:val="center"/></w:tcPr><w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:t>&lt; 1 个工作日</w:t></w:r></w:p></w:tc>
      </w:tr>
    </w:tbl>

    <!-- Section Page Settings (Standard A4: 210mm x 297mm, 2.54cm margins) -->
    <w:sectPr>
      <w:pgSz w:w="11906" w:h="16838"/>
      <w:pgMar w:top="1440" w:right="1800" w:bottom="1440" w:left="1800" w:header="720" w:footer="720"/>
    </w:sectPr>
  </w:body>
</w:document>`;

  addZipFile('word/document.xml', documentXml);
  const buffer = await zip.generateAsync({ type: 'arraybuffer', platform: 'DOS' });
  return arrayBufferToBase64(buffer);
}

/**
 * Builds authentic OpenXML (.docx) binary for the Standard Cloud Platform Agreement (doc-001)
 */
export function buildStandardCloudContractDocx(): Promise<string> {
  if (!standardCloudDocxPromise) {
    standardCloudDocxPromise = buildStandardCloudContractDocxUncached();
  }
  return standardCloudDocxPromise;
}

async function buildStandardCloudContractDocxUncached(): Promise<string> {
  const zip = new JSZip();
  const addZipFile = (filePath: string, data: string) =>
    zip.file(filePath, data, { date: DETERMINISTIC_DOCX_DATE, createFolders: false });

  addZipFile(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
</Types>`
  );

  addZipFile(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`
  );

  addZipFile(
    'word/_rels/document.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`
  );

  addZipFile(
    'word/styles.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:docDefaults>
    <w:rPrDefault>
      <w:rPr>
        <w:rFonts w:ascii="Calibri" w:eastAsia="SimSun" w:hAnsi="Calibri" w:cs="SimSun"/>
        <w:sz w:val="21"/>
        <w:szCs w:val="21"/>
        <w:color w:val="111827"/>
      </w:rPr>
    </w:rPrDefault>
    <w:pPrDefault>
      <w:pPr>
        <w:spacing w:line="280" w:lineRule="auto" w:before="0" w:after="40"/>
      </w:pPr>
    </w:pPrDefault>
  </w:docDefaults>
  <w:style w:type="paragraph" w:styleId="ContractTitle">
    <w:name w:val="Contract Title"/>
    <w:pPr>
      <w:jc w:val="center"/>
      <w:spacing w:before="120" w:after="160"/>
    </w:pPr>
    <w:rPr>
      <w:b/>
      <w:sz w:val="36"/>
      <w:color w:val="111827"/>
    </w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="ArticleHeading">
    <w:name w:val="Article Heading"/>
    <w:pPr>
      <w:spacing w:before="140" w:after="40"/>
    </w:pPr>
    <w:rPr>
      <w:b/>
      <w:sz w:val="24"/>
      <w:color w:val="111827"/>
    </w:rPr>
  </w:style>
</w:styles>`
  );

  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p>
      <w:pPr><w:pStyle w:val="ContractTitle"/></w:pPr>
      <w:r><w:t>智能云平台定制开发与技术服务协议</w:t></w:r>
    </w:p>
    <w:p>
      <w:pPr><w:jc w:val="center"/><w:spacing w:after="160"/></w:pPr>
      <w:r><w:rPr><w:color w:val="6B7280"/><w:sz w:val="18"/></w:rPr><w:t>合同编号：HC-DEV-2026-0319    签订地点：北京市海淀区中关村软件园</w:t></w:r>
    </w:p>

    <w:p><w:pPr><w:spacing w:after="20"/></w:pPr><w:r><w:rPr><w:b/></w:rPr><w:t>甲方（委托方）：未来数字动力智能科技（上海）有限公司</w:t></w:r></w:p>
    <w:p><w:pPr><w:spacing w:after="20"/></w:pPr><w:r><w:t>统一社会信用代码：91310000MA1FL8888X</w:t></w:r></w:p>
    <w:p><w:pPr><w:spacing w:after="20"/></w:pPr><w:r><w:t>法定代表人：张志远        联系电话：021-68889900</w:t></w:r></w:p>
    <w:p><w:pPr><w:spacing w:after="60"/></w:pPr><w:r><w:t>注册地址：上海市浦东新区张江高科技园区科苑路88号</w:t></w:r></w:p>

    <w:p><w:pPr><w:spacing w:after="20"/></w:pPr><w:r><w:rPr><w:b/></w:rPr><w:t>乙方（开发方）：北京华创数字科技有限公司</w:t></w:r></w:p>
    <w:p><w:pPr><w:spacing w:after="20"/></w:pPr><w:r><w:t>统一社会信用代码：91110108MA00998877</w:t></w:r></w:p>
    <w:p><w:pPr><w:spacing w:after="20"/></w:pPr><w:r><w:t>法定代表人：张建国        联系电话：010-88009922</w:t></w:r></w:p>
    <w:p><w:pPr><w:spacing w:after="80"/></w:pPr><w:r><w:t>注册地址：北京市海淀区中关村软件园二期信息路12号</w:t></w:r></w:p>

    <w:p><w:pPr><w:spacing w:after="20"/></w:pPr><w:r><w:rPr><w:b/></w:rPr><w:t>鉴于：</w:t></w:r></w:p>
    <w:p>
      <w:pPr><w:ind w:firstLine="420"/><w:spacing w:after="60"/></w:pPr>
      <w:r><w:t>甲方委托乙方开发“下一代多租户智能电子签章与数字资产流转中台系统”，包含PC端管理控制台、手机H5/小程序移动签署端、印章生命周期安全加密芯片SDK接口等全套交付物。双方在平等自愿、互利共赢原则上，依照相关法律法规，经友好协商订立本协议并共同遵守。</w:t></w:r>
    </w:p>

    <w:p><w:pPr><w:pStyle w:val="ArticleHeading"/></w:pPr><w:r><w:t>第一条 项目内容及开发目标</w:t></w:r></w:p>
    <w:p>
      <w:pPr><w:ind w:firstLine="420"/><w:spacing w:after="60"/></w:pPr>
      <w:r><w:t>乙方负责为甲方定制开发企业级智能印章与电子合同签署存证中台。系统须满足国家密码管理局商用密码安全性评估标准，支持高并发安全加密签名验签、全生命周期印章权限审计、PDF/DOCX高保真压印与区块链存证溯源。</w:t></w:r>
    </w:p>

    <w:p><w:pPr><w:pStyle w:val="ArticleHeading"/></w:pPr><w:r><w:t>第二条 交付里程碑与款项支付计划</w:t></w:r></w:p>
    <w:tbl>
      <w:tblPr>
        <w:tblW w:w="8300" w:type="dxa"/>
        <w:tblBorders>
          <w:top w:val="single" w:sz="6" w:space="0" w:color="374151"/>
          <w:left w:val="single" w:sz="6" w:space="0" w:color="374151"/>
          <w:bottom w:val="single" w:sz="6" w:space="0" w:color="374151"/>
          <w:right w:val="single" w:sz="6" w:space="0" w:color="374151"/>
          <w:insideH w:val="single" w:sz="4" w:space="0" w:color="4B5563"/>
          <w:insideV w:val="single" w:sz="4" w:space="0" w:color="4B5563"/>
        </w:tblBorders>
        <w:tblCellMar>
          <w:top w:w="100" w:type="dxa"/>
          <w:left w:w="120" w:type="dxa"/>
          <w:bottom w:w="100" w:type="dxa"/>
          <w:right w:w="120" w:type="dxa"/>
        </w:tblCellMar>
      </w:tblPr>
      <w:tblGrid>
        <w:gridCol w:w="1300"/>
        <w:gridCol w:w="3800"/>
        <w:gridCol w:w="1600"/>
        <w:gridCol w:w="1600"/>
      </w:tblGrid>
      <w:tr>
        <w:tc><w:tcPr><w:shd w:val="clear" w:color="auto" w:fill="F3F4F6"/><w:vAlign w:val="center"/></w:tcPr><w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:rPr><w:b/></w:rPr><w:t>阶段编号</w:t></w:r></w:p></w:tc>
        <w:tc><w:tcPr><w:shd w:val="clear" w:color="auto" w:fill="F3F4F6"/><w:vAlign w:val="center"/></w:tcPr><w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:rPr><w:b/></w:rPr><w:t>开发交付内容</w:t></w:r></w:p></w:tc>
        <w:tc><w:tcPr><w:shd w:val="clear" w:color="auto" w:fill="F3F4F6"/><w:vAlign w:val="center"/></w:tcPr><w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:rPr><w:b/></w:rPr><w:t>工期计划</w:t></w:r></w:p></w:tc>
        <w:tc><w:tcPr><w:shd w:val="clear" w:color="auto" w:fill="F3F4F6"/><w:vAlign w:val="center"/></w:tcPr><w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:rPr><w:b/></w:rPr><w:t>支付比例 / 金额</w:t></w:r></w:p></w:tc>
      </w:tr>
      <w:tr>
        <w:tc><w:tcPr><w:vAlign w:val="center"/></w:tcPr><w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:t>Stage-01</w:t></w:r></w:p></w:tc>
        <w:tc><w:tcPr><w:vAlign w:val="center"/></w:tcPr><w:p><w:r><w:t>系统架构设计、电子签章算法与UI原型确认</w:t></w:r></w:p></w:tc>
        <w:tc><w:tcPr><w:vAlign w:val="center"/></w:tcPr><w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:t>合同生效后15日</w:t></w:r></w:p></w:tc>
        <w:tc><w:tcPr><w:vAlign w:val="center"/></w:tcPr><w:p><w:pPr><w:jc w:val="right"/></w:pPr><w:r><w:t>40% (¥512,000.00)</w:t></w:r></w:p></w:tc>
      </w:tr>
      <w:tr>
        <w:tc><w:tcPr><w:vAlign w:val="center"/></w:tcPr><w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:t>Stage-02</w:t></w:r></w:p></w:tc>
        <w:tc><w:tcPr><w:vAlign w:val="center"/></w:tcPr><w:p><w:r><w:t>核心业务中台、印章权限管理及移动签署端上线</w:t></w:r></w:p></w:tc>
        <w:tc><w:tcPr><w:vAlign w:val="center"/></w:tcPr><w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:t>合同生效后45日</w:t></w:r></w:p></w:tc>
        <w:tc><w:tcPr><w:vAlign w:val="center"/></w:tcPr><w:p><w:pPr><w:jc w:val="right"/></w:pPr><w:r><w:t>40% (¥512,000.00)</w:t></w:r></w:p></w:tc>
      </w:tr>
      <w:tr>
        <w:tc><w:tcPr><w:vAlign w:val="center"/></w:tcPr><w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:t>Stage-03</w:t></w:r></w:p></w:tc>
        <w:tc><w:tcPr><w:vAlign w:val="center"/></w:tcPr><w:p><w:r><w:t>全面验收通过、交付存证接口并提供质保服务</w:t></w:r></w:p></w:tc>
        <w:tc><w:tcPr><w:vAlign w:val="center"/></w:tcPr><w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:t>系统验收合格之日</w:t></w:r></w:p></w:tc>
        <w:tc><w:tcPr><w:vAlign w:val="center"/></w:tcPr><w:p><w:pPr><w:jc w:val="right"/></w:pPr><w:r><w:t>20% (¥256,000.00)</w:t></w:r></w:p></w:tc>
      </w:tr>
    </w:tbl>

    <w:p><w:pPr><w:pStyle w:val="ArticleHeading"/></w:pPr><w:r><w:t>第三条 法律效力与防篡改存证声明</w:t></w:r></w:p>
    <w:p>
      <w:pPr><w:ind w:firstLine="420"/><w:spacing w:after="40"/></w:pPr>
      <w:r><w:t>本合同根据《中华人民共和国民法典》及《中华人民共和国电子签名法》制定。双方在此确认，通过本电子签约中台完成的带有时戳与防伪数字指纹的电子签署，具备与线下纸质盖章同等的法律约束力。</w:t></w:r>
    </w:p>
    <w:p>
      <w:pPr><w:ind w:firstLine="420"/><w:spacing w:after="60"/></w:pPr>
      <w:r><w:t>任何一方未经对方书面许可，不得泄露本协议涉及的技术方案、商业机密及接口密钥等敏感信息。</w:t></w:r>
    </w:p>

    <!-- Signature Block: 2-column borderless table -->
    <w:p>
      <w:pPr><w:spacing w:before="120" w:after="60"/><w:jc w:val="center"/></w:pPr>
      <w:r><w:rPr><w:color w:val="6B7280"/><w:sz w:val="18"/></w:rPr><w:t>（以下无正文，为协议双方盖章签署栏）</w:t></w:r>
    </w:p>
    <w:tbl>
      <w:tblPr>
        <w:tblW w:w="8300" w:type="dxa"/>
        <w:tblBorders>
          <w:top w:val="none" w:sz="0" w:space="0" w:color="auto"/>
          <w:left w:val="none" w:sz="0" w:space="0" w:color="auto"/>
          <w:bottom w:val="none" w:sz="0" w:space="0" w:color="auto"/>
          <w:right w:val="none" w:sz="0" w:space="0" w:color="auto"/>
          <w:insideH w:val="none" w:sz="0" w:space="0" w:color="auto"/>
          <w:insideV w:val="none" w:sz="0" w:space="0" w:color="auto"/>
        </w:tblBorders>
        <w:tblCellMar>
          <w:top w:w="60" w:type="dxa"/>
          <w:left w:w="80" w:type="dxa"/>
          <w:bottom w:w="60" w:type="dxa"/>
          <w:right w:w="80" w:type="dxa"/>
        </w:tblCellMar>
      </w:tblPr>
      <w:tblGrid>
        <w:gridCol w:w="4150"/>
        <w:gridCol w:w="4150"/>
      </w:tblGrid>
      <w:tr>
        <w:tc>
          <w:p><w:pPr><w:spacing w:after="30"/></w:pPr><w:r><w:rPr><w:b/></w:rPr><w:t>甲方（盖章）：</w:t></w:r></w:p>
          <w:p><w:pPr><w:spacing w:after="50"/></w:pPr><w:r><w:t>未来数字动力智能科技（上海）有限公司</w:t></w:r></w:p>
          <w:p><w:pPr><w:spacing w:after="40"/></w:pPr><w:r><w:t>法定代表人或授权代表 (签字)：张志远</w:t></w:r></w:p>
          <w:p><w:pPr><w:spacing w:after="40"/></w:pPr><w:r><w:t>签订日期：2026 年 11 月 09 日</w:t></w:r></w:p>
        </w:tc>
        <w:tc>
          <w:p><w:pPr><w:spacing w:after="30"/></w:pPr><w:r><w:rPr><w:b/></w:rPr><w:t>乙方（盖章）：</w:t></w:r></w:p>
          <w:p><w:pPr><w:spacing w:after="50"/></w:pPr><w:r><w:t>北京华创数字科技有限公司</w:t></w:r></w:p>
          <w:p><w:pPr><w:spacing w:after="40"/></w:pPr><w:r><w:t>法定代表人或授权代表 (签字)：张建国</w:t></w:r></w:p>
          <w:p><w:pPr><w:spacing w:after="40"/></w:pPr><w:r><w:t>签订日期：2026 年 11 月 09 日</w:t></w:r></w:p>
        </w:tc>
      </w:tr>
    </w:tbl>

    <w:sectPr>
      <w:pgSz w:w="11906" w:h="16838"/>
      <w:pgMar w:top="1440" w:right="1800" w:bottom="1440" w:left="1800" w:header="720" w:footer="720"/>
    </w:sectPr>
  </w:body>
</w:document>`;

  addZipFile('word/document.xml', documentXml);
  const buffer = await zip.generateAsync({ type: 'arraybuffer', platform: 'DOS' });
  return arrayBufferToBase64(buffer);
}

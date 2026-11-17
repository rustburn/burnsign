/**
 * Generates vector SVGs for standard Chinese official seals:
 * 1. Round Company Seal (圆形公章, 40mm)
 * 2. Oval Contract Seal (椭圆形合同专用章, 45x30mm)
 * 3. Square Personal/Legal Rep Seal (方形私章/法人章)
 */

export function svgToDataUrl(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

/**
 * Standard Round Official Company Seal with five-pointed star, circular company text, and security code
 */
export function generateRoundCompanySealSvg(
  companyName: string = '北京华创数字科技有限公司',
  securityCode: string = '1101080088921',
  color: string = '#d32029'
): string {
  const size = 300;
  const cx = 150;
  const cy = 150;
  const r = 135;
  const textRadius = 100;

  // Compute curved text along upper arc
  // Characters distributed from approx 220° to -40° (top hemisphere)
  const chars = companyName.split('');
  const totalAngle = Math.min(240, chars.length * 16);
  const startAngle = -90 - totalAngle / 2;
  const step = totalAngle / Math.max(1, chars.length - 1);

  const textNodes = chars.map((char, index) => {
    const angle = startAngle + index * step;
    const rad = (angle * Math.PI) / 180;
    const x = cx + textRadius * Math.cos(rad);
    const y = cy + textRadius * Math.sin(rad);
    const rot = angle + 90; // tangent to circle
    return `<text x="${x.toFixed(2)}" y="${y.toFixed(2)}" transform="rotate(${rot.toFixed(1)}, ${x.toFixed(2)}, ${y.toFixed(2)})" font-family="'Songti SC', 'STSong', 'SimSun', 'Noto Serif SC', serif" font-weight="900" font-size="22" fill="${color}" text-anchor="middle" dominant-baseline="central">${char}</text>`;
  }).join('\n');

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}">
  <defs>
    <!-- Subtle seal ink texture filter -->
    <filter id="ink-texture" x="-10%" y="-10%" width="120%" height="120%">
      <feTurbulence type="fractalNoise" baseFrequency="0.04" numOctaves="3" result="noise" />
      <feDisplacementMap in="SourceGraphic" in2="noise" scale="1.5" xChannelSelector="R" yChannelSelector="G" />
    </filter>
  </defs>
  <g filter="url(#ink-texture)">
    <!-- Outer thick ring -->
    <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${color}" stroke-width="8" />
    <!-- Inner faint ring for traditional look -->
    <circle cx="${cx}" cy="${cy}" r="${r - 5}" fill="none" stroke="${color}" stroke-width="1.2" opacity="0.8" />
    
    <!-- Central Five-pointed Star -->
    <polygon points="150,92 162,128 200,128 170,150 181,186 150,164 119,186 130,150 100,128 138,128" fill="${color}" />

    <!-- Curved Company Name Text -->
    ${textNodes}

    <!-- Security Registration Code at Bottom Arc -->
    <text x="${cx}" y="246" font-family="'Courier New', monospace" font-weight="bold" font-size="13" letter-spacing="4" fill="${color}" text-anchor="middle">${securityCode}</text>
  </g>
</svg>`;
}

/**
 * Standard Oval Contract Seal (椭圆形合同专用章)
 */
export function generateOvalContractSealSvg(
  companyName: string = '北京华创数字科技有限公司',
  subText: string = '合同专用章',
  securityCode: string = '1101080088921',
  color: string = '#d32029'
): string {
  const width = 320;
  const height = 220;
  const cx = 160;
  const cy = 110;
  const rx = 145;
  const ry = 95;

  // Characters distributed along top ellipse
  const chars = companyName.split('');
  const totalAngle = Math.min(180, chars.length * 13);
  const startAngle = -90 - totalAngle / 2;
  const step = totalAngle / Math.max(1, chars.length - 1);

  const textNodes = chars.map((char, index) => {
    const angle = startAngle + index * step;
    const rad = (angle * Math.PI) / 180;
    // Elliptical coordinate for text path
    const tx = cx + (rx - 28) * Math.cos(rad);
    const ty = cy + (ry - 24) * Math.sin(rad);
    const rot = angle + 90;
    return `<text x="${tx.toFixed(2)}" y="${ty.toFixed(2)}" transform="rotate(${rot.toFixed(1)}, ${tx.toFixed(2)}, ${ty.toFixed(2)})" font-family="'Songti SC', 'STSong', 'SimSun', serif" font-weight="900" font-size="18" fill="${color}" text-anchor="middle" dominant-baseline="central">${char}</text>`;
  }).join('\n');

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">
  <defs>
    <filter id="ink-texture-oval">
      <feTurbulence type="fractalNoise" baseFrequency="0.04" numOctaves="3" result="noise" />
      <feDisplacementMap in="SourceGraphic" in2="noise" scale="1.5" xChannelSelector="R" yChannelSelector="G" />
    </filter>
  </defs>
  <g filter="url(#ink-texture-oval)">
    <!-- Outer thick ellipse -->
    <ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="none" stroke="${color}" stroke-width="7" />
    <ellipse cx="${cx}" cy="${cy}" rx="${rx - 5}" ry="${ry - 5}" fill="none" stroke="${color}" stroke-width="1.2" opacity="0.8" />
    
    <!-- Central Five-pointed Star -->
    <polygon points="160,68 168,90 190,90 172,103 179,125 160,112 141,125 148,103 130,90 152,90" fill="${color}" />

    <!-- Center Sub-title e.g. 合同专用章 / 财务专用章 -->
    <text x="${cx}" y="146" font-family="'Songti SC', 'STSong', 'SimSun', serif" font-weight="900" font-size="20" letter-spacing="4" fill="${color}" text-anchor="middle">${subText}</text>

    <!-- Company name along arc -->
    ${textNodes}

    <!-- Security Code at bottom -->
    <text x="${cx}" y="186" font-family="'Courier New', monospace" font-weight="bold" font-size="12" letter-spacing="2" fill="${color}" text-anchor="middle">${securityCode}</text>
  </g>
</svg>`;
}

/**
 * Standard Square Personal / Legal Representative Seal (方形私章/法人印)
 */
export function generateSquarePersonalSealSvg(
  personName: string = '张建国',
  title: string = '印',
  color: string = '#d32029'
): string {
  const size = 200;
  const fullName = `${personName}${title || '印'}`;
  // Traditional seal: 2x2 or 4 chars in clockwise or right-to-left columns
  const chars = fullName.slice(0, 4).padEnd(4, '印').split('');
  // Traditional Chinese layout: top-right -> bottom-right -> top-left -> bottom-left
  // e.g. for "张建国印":
  // col 1 (right): [0] 张, [1] 建
  // col 2 (left):  [2] 国, [3] 印
  const [c1, c2, c3, c4] = chars;

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}">
  <defs>
    <filter id="ink-texture-square">
      <feTurbulence type="fractalNoise" baseFrequency="0.05" numOctaves="3" result="noise" />
      <feDisplacementMap in="SourceGraphic" in2="noise" scale="1.5" xChannelSelector="R" yChannelSelector="G" />
    </filter>
  </defs>
  <g filter="url(#ink-texture-square)">
    <!-- Square double border -->
    <rect x="10" y="10" width="180" height="180" rx="8" fill="none" stroke="${color}" stroke-width="9" />
    <rect x="20" y="20" width="160" height="160" rx="4" fill="none" stroke="${color}" stroke-width="1.5" opacity="0.8" />
    
    <!-- 4-Grid Seal Characters (traditional seal script/Kaiti) -->
    <text x="135" y="70" font-family="'LiSu', 'STXingkai', 'Songti SC', serif" font-weight="bold" font-size="44" fill="${color}" text-anchor="middle" dominant-baseline="central">${c1}</text>
    <text x="135" y="132" font-family="'LiSu', 'STXingkai', 'Songti SC', serif" font-weight="bold" font-size="44" fill="${color}" text-anchor="middle" dominant-baseline="central">${c2}</text>
    <text x="65" y="70" font-family="'LiSu', 'STXingkai', 'Songti SC', serif" font-weight="bold" font-size="44" fill="${color}" text-anchor="middle" dominant-baseline="central">${c3}</text>
    <text x="65" y="132" font-family="'LiSu', 'STXingkai', 'Songti SC', serif" font-weight="bold" font-size="44" fill="${color}" text-anchor="middle" dominant-baseline="central">${c4}</text>
  </g>
</svg>`;
}

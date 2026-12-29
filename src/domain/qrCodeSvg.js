/**
 * Pure, zero-dependency ISO/IEC 18004 QR Code SVG generator (Byte mode, ECC Level L, Versions 1–6).
 * Generates scannable QR codes completely offline in the browser & Node tests,
 * complying strictly with MedChem ELN's zero-external-connection CSP policy.
 */

// Version 1..6 capacities for ECC Level L: [totalCodewords, ecCodewordsPerBlock, numBlocks]
const VERSION_TABLE_L = [
  null,
  { version: 1, size: 21, totalCodewords: 26, ecCodewords: 7, blocks: 1, align: [] },
  { version: 2, size: 25, totalCodewords: 44, ecCodewords: 10, blocks: 1, align: [6, 18] },
  { version: 3, size: 29, totalCodewords: 70, ecCodewords: 15, blocks: 1, align: [6, 22] },
  { version: 4, size: 33, totalCodewords: 100, ecCodewords: 20, blocks: 1, align: [6, 26] },
  { version: 5, size: 37, totalCodewords: 134, ecCodewords: 26, blocks: 1, align: [6, 30] },
  { version: 6, size: 41, totalCodewords: 172, ecCodewords: 18, blocks: 2, align: [6, 34] }
];

// GF(256) log/exp tables with primitive polynomial 0x11d
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) {
    GF_EXP[i] = GF_EXP[i - 255];
  }
})();

function gfMul(a, b) {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(degree) {
  let poly = new Uint8Array([1]);
  for (let i = 0; i < degree; i++) {
    const next = new Uint8Array(poly.length + 1);
    const factor = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], factor);
    }
    poly = next;
  }
  return poly;
}

function rsRemainder(data, ecLen) {
  const gen = rsGeneratorPoly(ecLen);
  const rem = new Uint8Array(ecLen);
  for (let i = 0; i < data.length; i++) {
    const factor = data[i] ^ rem[0];
    rem.copyWithin(0, 1);
    rem[ecLen - 1] = 0;
    for (let j = 0; j < ecLen; j++) {
      rem[j] ^= gfMul(gen[j + 1], factor);
    }
  }
  return rem;
}

function pickVersion(byteLen) {
  for (let v = 1; v <= 6; v++) {
    const spec = VERSION_TABLE_L[v];
    const dataCodewords = spec.totalCodewords - spec.ecCodewords * spec.blocks;
    // Byte mode header: 4 bits mode (0100) + 8 bits count (versions 1..9) = 12 bits -> 1.5 bytes; allow 2 bytes overhead
    if (byteLen + 2 <= dataCodewords) return spec;
  }
  return null;
}

function encodeCodewords(utf8Bytes, spec) {
  const dataCapacity = spec.totalCodewords - spec.ecCodewords * spec.blocks;
  const bits = [];
  const pushBits = (val, len) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
  };

  // Byte mode indicator = 0100
  pushBits(0b0100, 4);
  pushBits(utf8Bytes.length, 8);
  for (const b of utf8Bytes) pushBits(b, 8);

  const maxBits = dataCapacity * 8;
  pushBits(0, Math.min(4, maxBits - bits.length));
  while (bits.length % 8 !== 0) bits.push(0);

  const dataBytes = new Uint8Array(dataCapacity);
  let byteIdx = 0;
  for (let i = 0; i < bits.length; i += 8) {
    let val = 0;
    for (let b = 0; b < 8; b++) val = (val << 1) | bits[i + b];
    dataBytes[byteIdx++] = val;
  }
  const padBytes = [0xec, 0x11];
  let padIdx = 0;
  while (byteIdx < dataCapacity) {
    dataBytes[byteIdx++] = padBytes[padIdx % 2];
    padIdx++;
  }

  if (spec.blocks === 1) {
    const ec = rsRemainder(dataBytes, spec.ecCodewords);
    const out = new Uint8Array(spec.totalCodewords);
    out.set(dataBytes, 0);
    out.set(ec, dataBytes.length);
    return out;
  }

  // Interleave multi-block (Version 6 has 2 equal blocks)
  const blockDataLen = dataCapacity / spec.blocks;
  const dataBlocks = [];
  const ecBlocks = [];
  for (let b = 0; b < spec.blocks; b++) {
    const slice = dataBytes.slice(b * blockDataLen, (b + 1) * blockDataLen);
    dataBlocks.push(slice);
    ecBlocks.push(rsRemainder(slice, spec.ecCodewords));
  }

  const out = new Uint8Array(spec.totalCodewords);
  let offset = 0;
  for (let i = 0; i < blockDataLen; i++) {
    for (let b = 0; b < spec.blocks; b++) out[offset++] = dataBlocks[b][i];
  }
  for (let i = 0; i < spec.ecCodewords; i++) {
    for (let b = 0; b < spec.blocks; b++) out[offset++] = ecBlocks[b][i];
  }
  return out;
}

function bchFormatBits(eccLevelBits, maskPattern) {
  const data = (eccLevelBits << 3) | maskPattern;
  let rem = data << 10;
  for (let i = 14; i >= 10; i--) {
    if ((rem >>> i) & 1) rem ^= 0x537 << (i - 10);
  }
  return ((data << 10) | rem) ^ 0x5412;
}

function buildBaseMatrix(spec) {
  const n = spec.size;
  const modules = Array.from({ length: n }, () => new Uint8Array(n));
  const isFunc = Array.from({ length: n }, () => new Uint8Array(n));

  const setFunc = (r, c, dark) => {
    if (r < 0 || r >= n || c < 0 || c >= n) return;
    modules[r][c] = dark ? 1 : 0;
    isFunc[r][c] = 1;
  };

  const placeFinder = (top, left) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const isBorder = dr === -1 || dr === 7 || dc === -1 || dc === 7;
        const isOuter = dr === 0 || dr === 6 || dc === 0 || dc === 6;
        const isInner = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
        setFunc(top + dr, left + dc, !isBorder && (isOuter || isInner));
      }
    }
  };

  placeFinder(0, 0);
  placeFinder(0, n - 7);
  placeFinder(n - 7, 0);

  // Timing patterns
  for (let i = 8; i < n - 8; i++) {
    const dark = i % 2 === 0;
    setFunc(6, i, dark);
    setFunc(i, 6, dark);
  }

  // Alignment patterns
  const coords = spec.align;
  for (let i = 0; i < coords.length; i++) {
    for (let j = 0; j < coords.length; j++) {
      if ((i === 0 && j === 0) || (i === 0 && j === coords.length - 1) || (i === coords.length - 1 && j === 0)) {
        continue;
      }
      const cr = coords[i];
      const cc = coords[j];
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const dark = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
          setFunc(cr + dr, cc + dc, dark);
        }
      }
    }
  }

  // Dark module + reserve format areas
  setFunc(4 * spec.version + 9, 8, true);
  for (let i = 0; i < 9; i++) {
    if (!isFunc[8][i]) setFunc(8, i, false);
    if (!isFunc[i][8]) setFunc(i, 8, false);
  }
  for (let i = 0; i < 8; i++) {
    if (!isFunc[8][n - 1 - i]) setFunc(8, n - 1 - i, false);
    if (!isFunc[n - 1 - i][8]) setFunc(n - 1 - i, 8, false);
  }

  return { modules, isFunc };
}

function drawFormatBits(modules, n, maskPattern) {
  // ECC Level L = 01
  const bits = bchFormatBits(0b01, maskPattern);
  for (let i = 0; i <= 5; i++) modules[8][i] = (bits >>> i) & 1;
  modules[8][7] = (bits >>> 6) & 1;
  modules[8][8] = (bits >>> 7) & 1;
  modules[7][8] = (bits >>> 8) & 1;
  for (let i = 9; i < 15; i++) modules[14 - i][8] = (bits >>> i) & 1;

  for (let i = 0; i < 8; i++) modules[8][n - 1 - i] = (bits >>> i) & 1;
  for (let i = 8; i < 15; i++) modules[n - 15 + i][8] = (bits >>> i) & 1;
}

const MASK_FNS = [
  (r, c) => (r + c) % 2 === 0,
  (r) => r % 2 === 0,
  (_, c) => c % 3 === 0,
  (r, c) => (r + c) % 3 === 0
];

function scorePenalty(mat, n) {
  let penalty = 0;
  for (let r = 0; r < n; r++) {
    let runLen = 1;
    for (let c = 1; c < n; c++) {
      if (mat[r][c] === mat[r][c - 1]) {
        runLen++;
        if (runLen === 5) penalty += 3;
        else if (runLen > 5) penalty += 1;
      } else runLen = 1;
    }
  }
  for (let c = 0; c < n; c++) {
    let runLen = 1;
    for (let r = 1; r < n; r++) {
      if (mat[r][c] === mat[r - 1][c]) {
        runLen++;
        if (runLen === 5) penalty += 3;
        else if (runLen > 5) penalty += 1;
      } else runLen = 1;
    }
  }
  return penalty;
}

/**
 * Encodes a UTF-8 text string (up to ~130 bytes) into a QR boolean matrix.
 */
export function encodeQrMatrix(text) {
  const cleanText = String(text || '').trim() || 'MEDCHEM';
  const utf8 = new TextEncoder().encode(cleanText).slice(0, 130);
  const spec = pickVersion(utf8.length);
  if (!spec) throw new Error('Nội dung mã QR vượt quá giới hạn nhãn mẫu.');

  const codewords = encodeCodewords(utf8, spec);
  const { modules: baseModules, isFunc } = buildBaseMatrix(spec);
  const n = spec.size;

  // Place data bits in upward/downward 2-column zig-zag
  let bitIdx = 0;
  const totalBits = codewords.length * 8;
  let upward = true;
  for (let right = n - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < n; vert++) {
      const r = upward ? n - 1 - vert : vert;
      for (let j = 0; j < 2; j++) {
        const c = right - j;
        if (!isFunc[r][c]) {
          let dark = 0;
          if (bitIdx < totalBits) {
            dark = (codewords[bitIdx >>> 3] >>> (7 - (bitIdx & 7))) & 1;
            bitIdx++;
          }
          baseModules[r][c] = dark;
        }
      }
    }
    upward = !upward;
  }

  // Pick lowest-penalty mask among masks 0..3
  let bestMatrix = null;
  let bestScore = Infinity;
  for (let mask = 0; mask < MASK_FNS.length; mask++) {
    const candidate = baseModules.map((row) => Uint8Array.from(row));
    const fn = MASK_FNS[mask];
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        if (!isFunc[r][c] && fn(r, c)) candidate[r][c] ^= 1;
      }
    }
    drawFormatBits(candidate, n, mask);
    const score = scorePenalty(candidate, n);
    if (score < bestScore) {
      bestScore = score;
      bestMatrix = candidate;
    }
  }

  return {
    size: n,
    version: spec.version,
    matrix: bestMatrix
  };
}

/**
 * Renders a crisp, print-ready standalone SVG string for a QR code with quiet zone.
 */
export function renderQrCodeSvg(text, { margin = 3, darkColor = '#0f172a', lightColor = '#ffffff' } = {}) {
  const { size, matrix } = encodeQrMatrix(text);
  const viewSize = size + margin * 2;
  const paths = [];

  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (matrix[r][c]) {
        paths.push(`M${c + margin},${r + margin}h1v1h-1z`);
      }
    }
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${viewSize} ${viewSize}" shape-rendering="crispEdges" role="img" aria-label="QR ${String(text).replace(/"/g, '')}"><rect width="100%" height="100%" fill="${lightColor}"/><path d="${paths.join('')}" fill="${darkColor}"/></svg>`;
}

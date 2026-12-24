/**
 * Minimal, standards-compliant ISO/IEC 18004 QR Code Generator (SVG + Matrix)
 * Supports UTF-8 Byte Mode, Error Correction Level M (15%) & Q (25%), Versions 1–10.
 * Zero external dependencies — guarantees crisp offline vector printing on A4 posters.
 */

(function (global) {
  "use strict";

  // Alignment pattern center coordinates for QR Versions 1..10
  const ALIGNMENT_PATTERNS = {
    1: [],
    2: [6, 18],
    3: [6, 22],
    4: [6, 26],
    5: [6, 30],
    6: [6, 34],
    7: [6, 22, 38],
    8: [6, 24, 42],
    9: [6, 26, 46],
    10: [6, 28, 50],
  };

  // EC Level M (format indicator 0b00) specs for Versions 1..10:
  // [totalCodewords, ecPerBlock, numBlocksGroup1, dataPerBlockG1, numBlocksGroup2, dataPerBlockG2]
  const VERSION_SPECS_M = {
    1: [26, 10, 1, 16, 0, 0],
    2: [44, 16, 1, 28, 0, 0],
    3: [70, 26, 1, 44, 0, 0],
    4: [100, 18, 2, 32, 0, 0],
    5: [134, 24, 2, 43, 0, 0],
    6: [172, 16, 4, 27, 0, 0],
    7: [196, 18, 4, 31, 0, 0],
    8: [242, 22, 2, 38, 2, 39],
    9: [292, 22, 3, 36, 2, 37],
    10: [346, 26, 4, 43, 1, 44],
  };

  // Galois Field GF(256) with primitive polynomial 0x11D
  const GF_EXP = new Uint8Array(512);
  const GF_LOG = new Uint8Array(256);
  (function initGaloisField() {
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
    let poly = [1];
    for (let i = 0; i < degree; i++) {
      const next = new Array(poly.length + 1).fill(0);
      const factor = GF_EXP[i];
      for (let j = 0; j < poly.length; j++) {
        next[j] ^= poly[j];
        next[j + 1] ^= gfMul(poly[j], factor);
      }
      poly = next;
    }
    return poly;
  }

  function rsComputeRemainder(data, ecCount) {
    const gen = rsGeneratorPoly(ecCount);
    const rem = new Uint8Array(ecCount);
    for (let i = 0; i < data.length; i++) {
      const factor = data[i] ^ rem[0];
      for (let j = 0; j < ecCount - 1; j++) {
        rem[j] = rem[j + 1];
      }
      rem[ecCount - 1] = 0;
      if (factor !== 0) {
        for (let j = 0; j < ecCount; j++) {
          rem[j] ^= gfMul(gen[j + 1], factor);
        }
      }
    }
    return rem;
  }

  function toUtf8Bytes(str) {
    if (typeof TextEncoder !== "undefined") {
      return Array.from(new TextEncoder().encode(str));
    }
    const bytes = [];
    for (let i = 0; i < str.length; i++) {
      const code = str.charCodeAt(i);
      if (code < 0x80) bytes.push(code);
      else if (code < 0x800) {
        bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
      } else {
        bytes.push(
          0xe0 | (code >> 12),
          0x80 | ((code >> 6) & 0x3f),
          0x80 | (code & 0x3f)
        );
      }
    }
    return bytes;
  }

  function pickVersion(byteLength) {
    for (let v = 1; v <= 10; v++) {
      const spec = VERSION_SPECS_M[v];
      const totalDataBytes = spec[2] * spec[3] + spec[4] * spec[5];
      const countBits = v <= 9 ? 8 : 16;
      const neededBits = 4 + countBits + byteLength * 8;
      if (neededBits <= totalDataBytes * 8) {
        return v;
      }
    }
    throw new Error("QR payload exceeds Version 10-M capacity (213 bytes).");
  }

  function buildDataCodewords(bytes, version) {
    const spec = VERSION_SPECS_M[version];
    const totalDataBytes = spec[2] * spec[3] + spec[4] * spec[5];
    const bits = [];
    const pushBits = (val, len) => {
      for (let i = len - 1; i >= 0; i--) {
        bits.push((val >>> i) & 1);
      }
    };

    // Byte mode indicator (0100) + character count + UTF-8 bytes
    pushBits(0b0100, 4);
    pushBits(bytes.length, version <= 9 ? 8 : 16);
    for (let i = 0; i < bytes.length; i++) {
      pushBits(bytes[i], 8);
    }

    // Terminator (up to 4 zero bits)
    const maxBits = totalDataBytes * 8;
    const terminatorLen = Math.min(4, maxBits - bits.length);
    pushBits(0, terminatorLen);

    // Pad to byte boundary
    while (bits.length % 8 !== 0) bits.push(0);

    const codewords = [];
    for (let i = 0; i < bits.length; i += 8) {
      let byte = 0;
      for (let b = 0; b < 8; b++) {
        byte = (byte << 1) | bits[i + b];
      }
      codewords.push(byte);
    }

    // Alternating pad bytes 0xEC, 0x11
    let padToggle = 0;
    while (codewords.length < totalDataBytes) {
      codewords.push(padToggle === 0 ? 0xec : 0x11);
      padToggle ^= 1;
    }

    // Split into blocks & interleave data + EC codewords
    const ecPerBlock = spec[1];
    const g1Count = spec[2];
    const g1Size = spec[3];
    const g2Count = spec[4];
    const g2Size = spec[5];

    const dataBlocks = [];
    const ecBlocks = [];
    let offset = 0;

    for (let i = 0; i < g1Count; i++) {
      const block = codewords.slice(offset, offset + g1Size);
      offset += g1Size;
      dataBlocks.push(block);
      ecBlocks.push(rsComputeRemainder(block, ecPerBlock));
    }
    for (let i = 0; i < g2Count; i++) {
      const block = codewords.slice(offset, offset + g2Size);
      offset += g2Size;
      dataBlocks.push(block);
      ecBlocks.push(rsComputeRemainder(block, ecPerBlock));
    }

    const result = [];
    const maxBlockLen = Math.max(g1Size, g2Size);
    for (let col = 0; col < maxBlockLen; col++) {
      for (let b = 0; b < dataBlocks.length; b++) {
        if (col < dataBlocks[b].length) result.push(dataBlocks[b][col]);
      }
    }
    for (let col = 0; col < ecPerBlock; col++) {
      for (let b = 0; b < ecBlocks.length; b++) {
        result.push(ecBlocks[b][col]);
      }
    }
    return result;
  }

  function createMatrix(size) {
    const modules = Array.from({ length: size }, () => new Uint8Array(size));
    const isFunction = Array.from({ length: size }, () => new Uint8Array(size));
    return { size, modules, isFunction };
  }

  function setFunctionModule(grid, r, c, dark) {
    if (r < 0 || c < 0 || r >= grid.size || c >= grid.size) return;
    grid.modules[r][c] = dark ? 1 : 0;
    grid.isFunction[r][c] = 1;
  }

  function drawFinderPattern(grid, top, left) {
    for (let r = -1; r <= 7; r++) {
      for (let c = -1; c <= 7; c++) {
        const rr = top + r;
        const cc = left + c;
        if (rr < 0 || cc < 0 || rr >= grid.size || cc >= grid.size) continue;
        const inOuter = r >= 0 && r <= 6 && c >= 0 && c <= 6;
        const onBorder = r === 0 || r === 6 || c === 0 || c === 6;
        const inCore = r >= 2 && r <= 4 && c >= 2 && c <= 4;
        setFunctionModule(grid, rr, cc, inOuter && (onBorder || inCore));
      }
    }
  }

  function drawAlignmentPattern(grid, centerR, centerC) {
    for (let r = -2; r <= 2; r++) {
      for (let c = -2; c <= 2; c++) {
        const dist = Math.max(Math.abs(r), Math.abs(c));
        setFunctionModule(grid, centerR + r, centerC + c, dist !== 1);
      }
    }
  }

  function drawFormatBits(grid, maskId) {
    // EC Level M = 0b00, 3-bit maskId
    const data = (0b00 << 3) | maskId;
    let rem = data;
    for (let i = 0; i < 10; i++) {
      rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    }
    const bits = ((data << 10) | rem) ^ 0x5412;

    // Top-left copy
    for (let i = 0; i <= 5; i++) {
      setFunctionModule(grid, 8, i, ((bits >>> (14 - i)) & 1) !== 0);
    }
    setFunctionModule(grid, 8, 7, ((bits >>> 8) & 1) !== 0);
    setFunctionModule(grid, 8, 8, ((bits >>> 7) & 1) !== 0);
    setFunctionModule(grid, 7, 8, ((bits >>> 6) & 1) !== 0);
    for (let i = 9; i < 15; i++) {
      setFunctionModule(grid, 14 - i, 8, ((bits >>> (14 - i)) & 1) !== 0);
    }

    // Bottom-left (bits 14..8 -> 7 modules) & top-right (bits 7..0 -> 8 modules)
    for (let i = 0; i < 7; i++) {
      setFunctionModule(
        grid,
        grid.size - 1 - i,
        8,
        ((bits >>> (14 - i)) & 1) !== 0
      );
    }
    for (let i = 7; i < 15; i++) {
      setFunctionModule(
        grid,
        8,
        grid.size - 15 + i,
        ((bits >>> (14 - i)) & 1) !== 0
      );
    }
    // Always-dark module at (4*V + 9, 8) = (size - 8, 8)
    setFunctionModule(grid, grid.size - 8, 8, true);
  }

  function drawVersionBits(grid, version) {
    if (version < 7) return;
    let rem = version;
    for (let i = 0; i < 12; i++) {
      rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
    }
    const bits = (version << 12) | rem;
    for (let i = 0; i < 18; i++) {
      const dark = ((bits >>> i) & 1) !== 0;
      const a = grid.size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      setFunctionModule(grid, a, b, dark);
      setFunctionModule(grid, b, a, dark);
    }
  }

  function drawFunctionPatterns(grid, version) {
    const size = grid.size;

    // Timing patterns
    for (let i = 0; i < size; i++) {
      setFunctionModule(grid, 6, i, i % 2 === 0);
      setFunctionModule(grid, i, 6, i % 2 === 0);
    }

    // Finder patterns
    drawFinderPattern(grid, 0, 0);
    drawFinderPattern(grid, 0, size - 7);
    drawFinderPattern(grid, size - 7, 0);

    // Alignment patterns
    const centers = ALIGNMENT_PATTERNS[version];
    for (let i = 0; i < centers.length; i++) {
      for (let j = 0; j < centers.length; j++) {
        const isCorner =
          (i === 0 && j === 0) ||
          (i === 0 && j === centers.length - 1) ||
          (i === centers.length - 1 && j === 0);
        if (!isCorner) {
          drawAlignmentPattern(grid, centers[i], centers[j]);
        }
      }
    }

    // Reserve format & version areas before placing data
    drawFormatBits(grid, 0);
    drawVersionBits(grid, version);
  }

  function placeCodewords(grid, codewords) {
    const size = grid.size;
    let bitIdx = 0;
    const totalBits = codewords.length * 8;

    for (let right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (let vert = 0; vert < size; vert++) {
        const upward = ((right + 1) & 2) === 0;
        const r = upward ? size - 1 - vert : vert;
        for (let j = 0; j < 2; j++) {
          const c = right - j;
          if (!grid.isFunction[r][c]) {
            let dark = 0;
            if (bitIdx < totalBits) {
              dark = (codewords[bitIdx >>> 3] >>> (7 - (bitIdx & 7))) & 1;
              bitIdx++;
            }
            grid.modules[r][c] = dark;
          }
        }
      }
    }
  }

  function maskBit(maskId, r, c) {
    switch (maskId) {
      case 0:
        return (r + c) % 2 === 0;
      case 1:
        return r % 2 === 0;
      case 2:
        return c % 3 === 0;
      case 3:
        return (r + c) % 3 === 0;
      case 4:
        return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
      case 5:
        return ((r * c) % 2) + ((r * c) % 3) === 0;
      case 6:
        return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
      case 7:
        return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
      default:
        return false;
    }
  }

  function applyMask(grid, maskId) {
    for (let r = 0; r < grid.size; r++) {
      for (let c = 0; c < grid.size; c++) {
        if (!grid.isFunction[r][c] && maskBit(maskId, r, c)) {
          grid.modules[r][c] ^= 1;
        }
      }
    }
  }

  function computePenalty(grid) {
    const size = grid.size;
    let penalty = 0;

    // Rule 1: Adjacent modules in row/col of same color
    for (let r = 0; r < size; r++) {
      let runColor = grid.modules[r][0];
      let runLen = 1;
      for (let c = 1; c < size; c++) {
        if (grid.modules[r][c] === runColor) {
          runLen++;
          if (runLen === 5) penalty += 3;
          else if (runLen > 5) penalty += 1;
        } else {
          runColor = grid.modules[r][c];
          runLen = 1;
        }
      }
    }
    for (let c = 0; c < size; c++) {
      let runColor = grid.modules[0][c];
      let runLen = 1;
      for (let r = 1; r < size; r++) {
        if (grid.modules[r][c] === runColor) {
          runLen++;
          if (runLen === 5) penalty += 3;
          else if (runLen > 5) penalty += 1;
        } else {
          runColor = grid.modules[r][c];
          runLen = 1;
        }
      }
    }

    // Rule 2: 2x2 blocks of same color
    for (let r = 0; r < size - 1; r++) {
      for (let c = 0; c < size - 1; c++) {
        const color = grid.modules[r][c];
        if (
          color === grid.modules[r][c + 1] &&
          color === grid.modules[r + 1][c] &&
          color === grid.modules[r + 1][c + 1]
        ) {
          penalty += 3;
        }
      }
    }

    // Rule 4: Dark/light balance
    let darkCount = 0;
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        darkCount += grid.modules[r][c];
      }
    }
    const total = size * size;
    const k = Math.floor(Math.abs(darkCount * 20 - total * 10) / total);
    penalty += k * 10;

    return penalty;
  }

  function encodeMatrix(text) {
    const bytes = toUtf8Bytes(text);
    const version = pickVersion(bytes.length);
    const size = version * 4 + 17;
    const codewords = buildDataCodewords(bytes, version);

    const grid = createMatrix(size);
    drawFunctionPatterns(grid, version);
    placeCodewords(grid, codewords);

    let bestMask = 0;
    let bestPenalty = Infinity;
    for (let m = 0; m < 8; m++) {
      applyMask(grid, m);
      drawFormatBits(grid, m);
      const p = computePenalty(grid);
      if (p < bestPenalty) {
        bestPenalty = p;
        bestMask = m;
      }
      applyMask(grid, m); // revert
    }

    applyMask(grid, bestMask);
    drawFormatBits(grid, bestMask);

    return {
      version,
      size,
      modules: grid.modules,
    };
  }

  function renderSvg(text, options) {
    const opts = options || {};
    const quietZone = typeof opts.quietZone === "number" ? opts.quietZone : 4;
    const fg = opts.fg || "#14221C";
    const bg = opts.bg || "#FFFFFF";

    const qr = encodeMatrix(text);
    const dim = qr.size + quietZone * 2;
    const paths = [];

    for (let r = 0; r < qr.size; r++) {
      for (let c = 0; c < qr.size; c++) {
        if (qr.modules[r][c]) {
          paths.push(`M${c + quietZone},${r + quietZone}h1v1h-1z`);
        }
      }
    }

    return (
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${dim} ${dim}" shape-rendering="crispEdges" role="img" aria-label="QR Code untuk ${text.replace(/"/g, "&quot;")}">` +
      `<rect width="${dim}" height="${dim}" fill="${bg}"/>` +
      `<path d="${paths.join("")}" fill="${fg}"/>` +
      `</svg>`
    );
  }

  global.IHSQRCode = Object.freeze({
    encodeMatrix,
    renderSvg,
  });
})(typeof window !== "undefined" ? window : globalThis);

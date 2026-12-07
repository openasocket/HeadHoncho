#!/usr/bin/env node
'use strict';
/**
 * HeadHoncho Dual Adaptive Visual Asset Generator (`scripts/build-assets.js`)
 *
 * Zero-dependency Node.js generator (`node:fs`, `node:path`, `node:zlib`) producing
 * deterministic vector SVGs, RGBA PNGs (pure CRC32 + `zlib.deflateSync`), and
 * multi-resolution Windows/Web `favicon.ico` (16/32/48/64/128/256px) for BOTH
 * alter-egos (`mike` — Mandate Mike / Michael, `michele` — Mandate Michele) and
 * BOTH themes:
 *   - Boardroom Ivory Light (default): #FAF7F2 ivory, #2C1E16 deep walnut ink,
 *     #B45309 antique brass, #CA8A04 warm gold, #E7DFD3 hairline
 *   - Walnut & Brass Dark: #14100E espresso walnut, #1E1714 boardroom panel,
 *     #D97706 burnished brass, #F5EFE6 crisp ivory
 * Harmonized with the Crew Universe Didot `C✦` / `Crew✦` North Star house system.
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const ROOT = path.resolve(__dirname, '..');
const CANVAS = 1024;

// ---------------------------------------------------------------------------
// 1. Dual Adaptive Palettes (Boardroom Ivory Light & Walnut & Brass Dark)
// ---------------------------------------------------------------------------

const PALETTES = {
  mikeLight: {
    id: 'mike-light',
    theme: 'light',
    alterEgo: 'mike',
    displayName: 'MANDATE MIKE',
    pairSubtitle: 'MANDATE MIKE · GOVERNANCE LAYER',
    bg0: '#FAF7F2',
    bg1: '#F1EAE0',
    panel: '#FAF7F2',
    border: '#E7DFD3',
    ink: '#2C1E16',
    inkMuted: '#6B5648',
    accent: '#B45309',
    gold: '#CA8A04',
    capBg: '#2C1E16',
    capFg: '#FAF7F2',
    rgbBg0: [250, 247, 242],
    rgbBg1: [239, 231, 220],
    rgbPanel: [250, 247, 242],
    rgbBorder: [231, 223, 211],
    rgbInk: [44, 30, 22],
    rgbInkMuted: [107, 86, 72],
    rgbAccent: [180, 83, 9],
    rgbGold: [202, 138, 4],
    rgbCapBg: [44, 30, 22],
    rgbCapFg: [250, 247, 242],
    rimAlpha: 0.2,
    glowAlpha: 0.34,
    sealGround: '#FAF7F2',
    sealSurface: '#F1EAE0',
    sealInk: '#2C1E16',
    sealAccent: '#B45309',
    sealAccent2: '#2C1E16',
    sealRibbonFill: '#92400E',
    sealRimOutline: '#2C1E16',
    sealRimOutlineAlpha: 0.25,
  },
  mikeDark: {
    id: 'mike-dark',
    theme: 'dark',
    alterEgo: 'mike',
    displayName: 'MANDATE MIKE',
    pairSubtitle: 'MANDATE MIKE · WALNUT & BRASS',
    bg0: '#1E1714',
    bg1: '#14100E',
    panel: '#1E1714',
    border: '#3A2C24',
    ink: '#F5EFE6',
    inkMuted: '#C5B6A6',
    accent: '#D97706',
    gold: '#F59E0B',
    capBg: '#D97706',
    capFg: '#14100E',
    rgbBg0: [30, 23, 20],
    rgbBg1: [20, 16, 14],
    rgbPanel: [30, 23, 20],
    rgbBorder: [58, 44, 36],
    rgbInk: [245, 239, 230],
    rgbInkMuted: [197, 182, 166],
    rgbAccent: [217, 119, 6],
    rgbGold: [245, 158, 11],
    rgbCapBg: [217, 119, 6],
    rgbCapFg: [20, 16, 14],
    rimAlpha: 0.24,
    glowAlpha: 0.46,
    sealGround: '#14100E',
    sealSurface: '#1E1714',
    sealInk: '#F5EFE6',
    sealAccent: '#D97706',
    sealAccent2: '#F5EFE6',
    sealRibbonFill: '#B45309',
    sealRimOutline: '#F5EFE6',
    sealRimOutlineAlpha: 0.22,
  },
  micheleLight: {
    id: 'michele-light',
    theme: 'light',
    alterEgo: 'michele',
    displayName: 'MANDATE MICHELE',
    pairSubtitle: 'MANDATE MICHELE · GOVERNANCE LAYER',
    bg0: '#FAF7F2',
    bg1: '#EFE6DA',
    panel: '#FAF7F2',
    border: '#E7DFD3',
    ink: '#2C1E16',
    inkMuted: '#6E5546',
    accent: '#9A3412',
    gold: '#CA8A04',
    capBg: '#2C1E16',
    capFg: '#FAF7F2',
    rgbBg0: [250, 247, 242],
    rgbBg1: [239, 230, 218],
    rgbPanel: [250, 247, 242],
    rgbBorder: [231, 223, 211],
    rgbInk: [44, 30, 22],
    rgbInkMuted: [110, 85, 70],
    rgbAccent: [154, 52, 18],
    rgbGold: [202, 138, 4],
    rgbCapBg: [44, 30, 22],
    rgbCapFg: [250, 247, 242],
    rimAlpha: 0.2,
    glowAlpha: 0.34,
    sealGround: '#FAF7F2',
    sealSurface: '#EFE6DA',
    sealInk: '#2C1E16',
    sealAccent: '#9A3412',
    sealAccent2: '#2C1E16',
    sealRibbonFill: '#9A3412',
    sealRimOutline: '#2C1E16',
    sealRimOutlineAlpha: 0.25,
  },
  micheleDark: {
    id: 'michele-dark',
    theme: 'dark',
    alterEgo: 'michele',
    displayName: 'MANDATE MICHELE',
    pairSubtitle: 'MANDATE MICHELE · WALNUT & BRASS',
    bg0: '#1E1714',
    bg1: '#14100E',
    panel: '#1E1714',
    border: '#423026',
    ink: '#F5EFE6',
    inkMuted: '#C8B8A8',
    accent: '#EA580C',
    gold: '#D97706',
    capBg: '#D97706',
    capFg: '#14100E',
    rgbBg0: [30, 23, 20],
    rgbBg1: [20, 16, 14],
    rgbPanel: [30, 23, 20],
    rgbBorder: [66, 48, 38],
    rgbInk: [245, 239, 230],
    rgbInkMuted: [200, 184, 168],
    rgbAccent: [234, 88, 12],
    rgbGold: [217, 119, 6],
    rgbCapBg: [217, 119, 6],
    rgbCapFg: [20, 16, 14],
    rimAlpha: 0.24,
    glowAlpha: 0.46,
    sealGround: '#14100E',
    sealSurface: '#1E1714',
    sealInk: '#F5EFE6',
    sealAccent: '#EA580C',
    sealAccent2: '#F59E0B',
    sealRibbonFill: '#9A3412',
    sealRimOutline: '#F5EFE6',
    sealRimOutlineAlpha: 0.22,
  },
};

// ---------------------------------------------------------------------------
// 2. Didot C✦ + Executive Governance Geometry (1024x1024 Artboard)
// ---------------------------------------------------------------------------

function evalCubic(p0, p1, p2, p3, t) {
  const mt = 1 - t;
  const mt2 = mt * mt;
  const t2 = t * t;
  return [
    mt2 * mt * p0[0] + 3 * mt2 * t * p1[0] + 3 * mt * t2 * p2[0] + t2 * t * p3[0],
    mt2 * mt * p0[1] + 3 * mt2 * t * p1[1] + 3 * mt * t2 * p2[1] + t2 * t * p3[1],
  ];
}

function sampleCubicSegments(segments, stepsPerSeg = 18) {
  const pts = [];
  for (let s = 0; s < segments.length; s++) {
    const [p0, p1, p2, p3] = segments[s];
    const start = s === 0 ? 0 : 1;
    for (let i = start; i <= stepsPerSeg; i++) {
      pts.push(evalCubic(p0, p1, p2, p3, i / stepsPerSeg));
    }
  }
  return pts;
}

/**
 * Canonical 4-point Polaris North Star (`✦`) harmonized with Crew Universe house brand.
 */
function buildNorthStarPolygon(cx, cy, boxSize) {
  const scale = boxSize / 24;
  const tx = cx - 12 * scale;
  const ty = cy - 12 * scale;
  const pt = (x, y) => [tx + x * scale, ty + y * scale];

  return sampleCubicSegments(
    [
      [pt(12, 1), pt(13.5, 8.5), pt(15.5, 10.5), pt(21.5, 12)],
      [pt(21.5, 12), pt(15.5, 13.5), pt(13.5, 15.5), pt(12, 23)],
      [pt(12, 23), pt(10.5, 15.5), pt(8.5, 13.5), pt(2.5, 12)],
      [pt(2.5, 12), pt(8.5, 10.5), pt(10.5, 8.5), pt(12, 1)],
    ],
    16
  );
}

/**
 * High-contrast Didot capital "C" closed polygon (Crew house spine).
 */
function buildDidotCPolygon(opticalSmall = false) {
  const cxOut = 486;
  const cyOut = 512;
  const rxOut = 276;
  const ryOut = 304;

  const cxIn = opticalSmall ? 544 : 532;
  const cyIn = 512;
  const rxIn = opticalSmall ? 182 : 198;
  const ryIn = opticalSmall ? 246 : 270;

  const pts = [];
  const serifRightX = 710;
  const serifLeftX = opticalSmall ? 680 : 692;
  const serifTopY = 216;
  const serifBottomY = opticalSmall ? 404 : 392;

  const startOuter = (-52 * Math.PI) / 180;
  const endOuter = (-304 * Math.PI) / 180;
  const outerSteps = 128;

  pts.push([serifRightX, serifBottomY]);
  pts.push([serifRightX, serifTopY]);
  pts.push([serifLeftX, serifTopY]);

  const pOuterStart = [
    cxOut + rxOut * Math.cos(startOuter),
    cyOut + ryOut * Math.sin(startOuter),
  ];
  const joinTop = sampleCubicSegments(
    [[[serifLeftX, serifTopY], [686, 248], [672, 262], pOuterStart]],
    10
  );
  for (let i = 1; i < joinTop.length; i++) pts.push(joinTop[i]);

  for (let i = 1; i <= outerSteps; i++) {
    const a = startOuter + (endOuter - startOuter) * (i / outerSteps);
    pts.push([cxOut + rxOut * Math.cos(a), cyOut + ryOut * Math.sin(a)]);
  }

  const endInner = (-300 * Math.PI) / 180;
  const startInner = (-44 * Math.PI) / 180;
  const pOuterEnd = pts[pts.length - 1];
  const pInnerStart = [
    cxIn + rxIn * Math.cos(endInner),
    cyIn + ryIn * Math.sin(endInner),
  ];
  const lowerTerm = sampleCubicSegments(
    [[pOuterEnd, [pOuterEnd[0] + 6, pOuterEnd[1] - 10], [pInnerStart[0] + 5, pInnerStart[1] + 5], pInnerStart]],
    8
  );
  for (let i = 1; i < lowerTerm.length; i++) pts.push(lowerTerm[i]);

  const innerSteps = 120;
  for (let i = 1; i <= innerSteps; i++) {
    const a = endInner + (startInner - endInner) * (i / innerSteps);
    pts.push([cxIn + rxIn * Math.cos(a), cyIn + ryIn * Math.sin(a)]);
  }

  const pInnerEnd = pts[pts.length - 1];
  const serifFillet = sampleCubicSegments(
    [[pInnerEnd, [688, 346], [702, 370], [serifRightX, serifBottomY]]],
    10
  );
  for (let i = 1; i < serifFillet.length; i++) pts.push(serifFillet[i]);

  return pts;
}

/**
 * HeadHoncho Executive Crest nestled inside the Didot C counter:
 * - Mike: Architectural Boardroom Pillar / Crowned Charter Pediment (dual-mode H/column symmetry)
 * - Michele: Faceted Executive Keystone / Compass Shield (decisive arbitration prism)
 */
function buildExecutiveCrestPolygon(alterEgo = 'mike') {
  if (alterEgo === 'michele') {
    return [
      [536, 368],
      [626, 444],
      [602, 608],
      [536, 656],
      [470, 608],
      [446, 444],
    ];
  }
  // Mike: Architectural Boardroom Pediment / Gavel Pillar
  return [
    [462, 412],
    [536, 372],
    [610, 412],
    [610, 446],
    [580, 446],
    [580, 600],
    [608, 600],
    [608, 634],
    [464, 634],
    [464, 600],
    [492, 600],
    [492, 446],
    [462, 446],
  ];
}

function polygonToSvgPath(pts) {
  if (pts.length === 0) return '';
  const parts = [`M${pts[0][0].toFixed(1)} ${pts[0][1].toFixed(1)}`];
  for (let i = 1; i < pts.length; i++) {
    parts.push(`L${pts[i][0].toFixed(1)} ${pts[i][1].toFixed(1)}`);
  }
  parts.push('Z');
  return parts.join(' ');
}

// ---------------------------------------------------------------------------
// 3. Anti-Aliased Scanline Rasterizer & Pure-Node PNG / ICO Encoders
// ---------------------------------------------------------------------------

function clampByte(v) {
  return v <= 0 ? 0 : v >= 255 ? 255 : Math.round(v);
}

function squircleMetric(x, y, halfSize, exponent = 4.6) {
  const dx = Math.abs(x - CANVAS / 2) / halfSize;
  const dy = Math.abs(y - CANVAS / 2) / halfSize;
  return Math.pow(dx, exponent) + Math.pow(dy, exponent);
}

function computePolygonCoverage(poly, size, sub = 4) {
  const cov = new Float32Array(size * size);
  const scale = CANVAS / size;
  const invSub = 1 / sub;
  const n = poly.length;

  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < n; i++) {
    const py = poly[i][1];
    if (py < minY) minY = py;
    if (py > maxY) maxY = py;
  }
  const rowStart = Math.max(0, Math.floor(minY / scale) - 1);
  const rowEnd = Math.min(size - 1, Math.ceil(maxY / scale) + 1);

  const xs = [];
  for (let py = rowStart; py <= rowEnd; py++) {
    const rowOffset = py * size;
    for (let sy = 0; sy < sub; sy++) {
      const y = (py + (sy + 0.5) * invSub) * scale;
      xs.length = 0;
      for (let i = 0, j = n - 1; i < n; j = i++) {
        const y0 = poly[j][1];
        const y1 = poly[i][1];
        if ((y0 <= y && y1 > y) || (y1 <= y && y0 > y)) {
          const t = (y - y0) / (y1 - y0);
          xs.push(poly[j][0] + t * (poly[i][0] - poly[j][0]));
        }
      }
      if (xs.length < 2) continue;
      xs.sort((a, b) => a - b);

      for (let k = 0; k + 1 < xs.length; k += 2) {
        const xStartPx = xs[k] / scale;
        const xEndPx = xs[k + 1] / scale;
        const ix0 = Math.max(0, Math.floor(xStartPx));
        const ix1 = Math.min(size - 1, Math.floor(xEndPx));
        for (let px = ix0; px <= ix1; px++) {
          const left = Math.max(px, xStartPx);
          const right = Math.min(px + 1, xEndPx);
          if (right > left) {
            cov[rowOffset + px] += (right - left) * invSub;
          }
        }
      }
    }
    for (let px = 0; px < size; px++) {
      const idx = rowOffset + px;
      if (cov[idx] > 1) cov[idx] = 1;
    }
  }
  return cov;
}

function renderEmblemRgba(size, palette, cPoly, crestPoly, starPoly, starCenter, enableGlow = true, sub = 4) {
  const rgba = new Uint8Array(size * size * 4);
  const cCov = computePolygonCoverage(cPoly, size, sub);
  const crestCov = computePolygonCoverage(crestPoly, size, sub);
  const starCov = computePolygonCoverage(starPoly, size, sub);

  const halfSquircle = 466;
  const innerRimHalf = 450;
  const scale = CANVAS / size;
  const aaWidth = Math.max(0.016, (2.2 * scale) / halfSquircle);

  const [bg0R, bg0G, bg0B] = palette.rgbBg0;
  const [bg1R, bg1G, bg1B] = palette.rgbBg1;
  const [rimR, rimG, rimB] = palette.rgbAccent;
  const [inkR, inkG, inkB] = palette.rgbInk;
  const [accR, accG, accB] = palette.rgbAccent;
  const [gldR, gldG, gldB] = palette.rgbGold;

  for (let py = 0; py < size; py++) {
    const cy = (py + 0.5) * scale;
    const rowOff = py * size;
    for (let px = 0; px < size; px++) {
      const cx = (px + 0.5) * scale;
      const idx = rowOff + px;

      const m = squircleMetric(cx, cy, halfSquircle);
      const sqAlpha = Math.max(0, Math.min(1, (1 + aaWidth - m) / (2 * aaWidth)));
      if (sqAlpha <= 0) continue;

      const gradT = Math.max(0, Math.min(1, (cx * 0.4226 + cy * 0.9063 - 140) / 1080));
      let r = bg0R * (1 - gradT) + bg1R * gradT;
      let g = bg0G * (1 - gradT) + bg1G * gradT;
      let b = bg0B * (1 - gradT) + bg1B * gradT;

      // Brass executive frame rim
      const mInner = squircleMetric(cx, cy, innerRimHalf);
      if (mInner >= 1 - aaWidth && m <= 1 + aaWidth) {
        const rimAlpha =
          palette.rimAlpha * Math.min(1, (mInner - (1 - aaWidth)) / (aaWidth * 1.4));
        if (rimAlpha > 0) {
          r = r * (1 - rimAlpha) + rimR * rimAlpha;
          g = g * (1 - rimAlpha) + rimG * rimAlpha;
          b = b * (1 - rimAlpha) + rimB * rimAlpha;
        }
      }

      // Warm gold Polaris aura
      if (enableGlow) {
        const sdx = cx - starCenter[0];
        const sdy = cy - starCenter[1];
        const sDist = Math.sqrt(sdx * sdx + sdy * sdy);
        if (sDist < 176) {
          const glowT = 1 - sDist / 176;
          const glowA = glowT * glowT * glowT * palette.glowAlpha;
          r = r * (1 - glowA) + gldR * glowA;
          g = g * (1 - glowA) + gldG * glowA;
          b = b * (1 - glowA) + gldB * glowA;
        }
      }

      // Executive crest inside Didot C counter
      const crA = crestCov[idx];
      if (crA > 0) {
        const blend = crA * 0.92;
        r = r * (1 - blend) + accR * blend;
        g = g * (1 - blend) + accG * blend;
        b = b * (1 - blend) + accB * blend;
      }

      // Didot C architectural spine
      const ca = cCov[idx];
      if (ca > 0) {
        r = r * (1 - ca) + inkR * ca;
        g = g * (1 - ca) + inkG * ca;
        b = b * (1 - ca) + inkB * ca;
      }

      // Polaris 4-point North Star ✦
      const sa = starCov[idx];
      if (sa > 0) {
        r = r * (1 - sa) + gldR * sa;
        g = g * (1 - sa) + gldG * sa;
        b = b * (1 - sa) + gldB * sa;
      }

      const out = idx * 4;
      rgba[out] = clampByte(r);
      rgba[out + 1] = clampByte(g);
      rgba[out + 2] = clampByte(b);
      rgba[out + 3] = clampByte(sqAlpha * 255);
    }
  }
  return rgba;
}

function downsampleRgba(src, srcSize, dstSize) {
  if (srcSize === dstSize) return src;
  const dst = new Uint8Array(dstSize * dstSize * 4);
  const ratio = srcSize / dstSize;

  for (let dy = 0; dy < dstSize; dy++) {
    const sy0 = dy * ratio;
    const sy1 = (dy + 1) * ratio;
    const iy0 = Math.floor(sy0);
    const iy1 = Math.min(srcSize, Math.ceil(sy1));
    for (let dx = 0; dx < dstSize; dx++) {
      const sx0 = dx * ratio;
      const sx1 = (dx + 1) * ratio;
      const ix0 = Math.floor(sx0);
      const ix1 = Math.min(srcSize, Math.ceil(sx1));

      let rSum = 0;
      let gSum = 0;
      let bSum = 0;
      let aSum = 0;
      let wSum = 0;

      for (let sy = iy0; sy < iy1; sy++) {
        const wy = Math.min(sy + 1, sy1) - Math.max(sy, sy0);
        for (let sx = ix0; sx < ix1; sx++) {
          const wx = Math.min(sx + 1, sx1) - Math.max(sx, sx0);
          const w = wx * wy;
          const off = (sy * srcSize + sx) * 4;
          const a = src[off + 3] / 255;
          rSum += src[off] * a * w;
          gSum += src[off + 1] * a * w;
          bSum += src[off + 2] * a * w;
          aSum += a * w;
          wSum += w;
        }
      }

      const out = (dy * dstSize + dx) * 4;
      const finalA = wSum > 0 ? aSum / wSum : 0;
      if (aSum > 1e-6) {
        dst[out] = clampByte(rSum / aSum);
        dst[out + 1] = clampByte(gSum / aSum);
        dst[out + 2] = clampByte(bSum / aSum);
      }
      dst[out + 3] = clampByte(finalA * 255);
    }
  }
  return dst;
}

// Helper to alpha-composite a square RGBA icon onto a rectangular RGBA canvas
function blitRgba(dst, dstW, dstH, src, srcSize, ox, oy) {
  for (let sy = 0; sy < srcSize; sy++) {
    const dy = oy + sy;
    if (dy < 0 || dy >= dstH) continue;
    for (let sx = 0; sx < srcSize; sx++) {
      const dx = ox + sx;
      if (dx < 0 || dx >= dstW) continue;
      const sOff = (sy * srcSize + sx) * 4;
      const sa = src[sOff + 3] / 255;
      if (sa <= 0) continue;
      const dOff = (dy * dstW + dx) * 4;
      const da = dst[dOff + 3] / 255;
      const outA = sa + da * (1 - sa);
      if (outA > 0) {
        dst[dOff] = clampByte((src[sOff] * sa + dst[dOff] * da * (1 - sa)) / outA);
        dst[dOff + 1] = clampByte((src[sOff + 1] * sa + dst[dOff + 1] * da * (1 - sa)) / outA);
        dst[dOff + 2] = clampByte((src[sOff + 2] * sa + dst[dOff + 2] * da * (1 - sa)) / outA);
        dst[dOff + 3] = clampByte(outA * 255);
      }
    }
  }
}

function distRoundedRect(px, py, x, y, w, h, r) {
  const cx = x + w / 2;
  const cy = y + h / 2;
  const qx = Math.abs(px - cx) - (w / 2 - r);
  const qy = Math.abs(py - cy) - (h / 2 - r);
  const ox = Math.max(qx, 0);
  const oy = Math.max(qy, 0);
  return Math.sqrt(ox * ox + oy * oy) + Math.min(Math.max(qx, qy), 0) - r;
}

function drawRoundedPanel(dst, w, h, x, y, rw, rh, radius, rgb0, rgb1, borderRgb, borderWidth = 2) {
  for (let py = 0; py < h; py++) {
    for (let px = 0; px < w; px++) {
      const d = distRoundedRect(px + 0.5, py + 0.5, x, y, rw, rh, radius);
      const alpha = Math.max(0, Math.min(1, 0.5 - d));
      if (alpha <= 0) continue;

      const t = Math.max(0, Math.min(1, (px / w) * 0.65 + (py / h) * 0.35));
      let r = rgb0[0] * (1 - t) + rgb1[0] * t;
      let g = rgb0[1] * (1 - t) + rgb1[1] * t;
      let b = rgb0[2] * (1 - t) + rgb1[2] * t;

      if (d > -borderWidth && borderRgb) {
        const ba = Math.max(0, Math.min(1, (d + borderWidth) / borderWidth));
        r = r * (1 - ba) + borderRgb[0] * ba;
        g = g * (1 - ba) + borderRgb[1] * ba;
        b = b * (1 - ba) + borderRgb[2] * ba;
      }

      const off = (py * w + px) * 4;
      dst[off] = clampByte(r);
      dst[off + 1] = clampByte(g);
      dst[off + 2] = clampByte(b);
      dst[off + 3] = clampByte(alpha * 255);
    }
  }
}

function fillRectRgba(dst, w, h, x, y, rw, rh, rgb, opacity = 1) {
  const x0 = Math.max(0, Math.floor(x));
  const y0 = Math.max(0, Math.floor(y));
  const x1 = Math.min(w, Math.ceil(x + rw));
  const y1 = Math.min(h, Math.ceil(y + rh));
  for (let py = y0; py < y1; py++) {
    for (let px = x0; px < x1; px++) {
      const off = (py * w + px) * 4;
      const da = dst[off + 3] / 255;
      const outA = opacity + da * (1 - opacity);
      if (outA > 0) {
        dst[off] = clampByte((rgb[0] * opacity + dst[off] * da * (1 - opacity)) / outA);
        dst[off + 1] = clampByte((rgb[1] * opacity + dst[off + 1] * da * (1 - opacity)) / outA);
        dst[off + 2] = clampByte((rgb[2] * opacity + dst[off + 2] * da * (1 - opacity)) / outA);
        dst[off + 3] = clampByte(outA * 255);
      }
    }
  }
}

function renderLogoPng(palette, emblemRgba96) {
  const w = 520;
  const h = 132;
  const rgba = new Uint8Array(w * h * 4);
  drawRoundedPanel(rgba, w, h, 2, 2, w - 4, h - 4, 18, palette.rgbBg0, palette.rgbBg1, palette.rgbBorder, 2);
  blitRgba(rgba, w, h, emblemRgba96, 96, 18, 18);

  // Executive typographic lockup bars + antique brass rule + 3 gate pillars
  fillRectRgba(rgba, w, h, 134, 34, 212, 16, palette.rgbInk, 0.92);
  fillRectRgba(rgba, w, h, 356, 34, 24, 16, palette.rgbGold, 0.95);
  fillRectRgba(rgba, w, h, 134, 62, 354, 2, palette.rgbAccent, 0.85);
  fillRectRgba(rgba, w, h, 134, 78, 110, 8, palette.rgbAccent, 0.88);
  fillRectRgba(rgba, w, h, 256, 78, 92, 8, palette.rgbInkMuted, 0.75);
  fillRectRgba(rgba, w, h, 360, 78, 108, 8, palette.rgbGold, 0.88);
  fillRectRgba(rgba, w, h, 134, 98, 224, 6, palette.rgbInkMuted, 0.55);
  return encodePng(w, h, rgba);
}

function renderBadgePng(palette, emblemRgba28) {
  const w = 360;
  const h = 44;
  const rgba = new Uint8Array(w * h * 4);
  drawRoundedPanel(rgba, w, h, 1, 1, w - 2, h - 2, 8, palette.rgbPanel, palette.rgbBg1, palette.rgbBorder, 1.5);
  // Left cap ribbon
  for (let py = 2; py < h - 2; py++) {
    for (let px = 2; px < 132; px++) {
      const off = (py * w + px) * 4;
      if (rgba[off + 3] > 0) {
        rgba[off] = palette.rgbCapBg[0];
        rgba[off + 1] = palette.rgbCapBg[1];
        rgba[off + 2] = palette.rgbCapBg[2];
      }
    }
  }
  blitRgba(rgba, w, h, emblemRgba28, 28, 8, 8);
  fillRectRgba(rgba, w, h, 44, 17, 74, 10, palette.rgbCapFg, 0.9);
  fillRectRgba(rgba, w, h, 148, 17, 60, 10, palette.rgbAccent, 0.92);
  fillRectRgba(rgba, w, h, 218, 17, 54, 10, palette.rgbInk, 0.88);
  fillRectRgba(rgba, w, h, 282, 17, 60, 10, palette.rgbGold, 0.92);
  return encodePng(w, h, rgba);
}

// ---------------------------------------------------------------------------
// 3b. Unified 512x512 Serrated Tax-Stamp Verification Seal Renderer (Pure Node)
// ---------------------------------------------------------------------------

function clampUnit(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function hexToRgba(hex, alpha = 1) {
  const clean = String(hex).replace('#', '');
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return [r, g, b, Math.round(clampUnit(alpha) * 255)];
}

function rosettePoints(cx, cy, rOuter, notches = 36, toothDepth = 16) {
  const pts = [];
  const total = notches * 2;
  const rInner = rOuter - toothDepth;
  for (let i = 0; i < total; i++) {
    const ang = -Math.PI / 2 + i * ((Math.PI * 2) / total);
    const r = i % 2 === 0 ? rOuter : rInner;
    pts.push([cx + Math.cos(ang) * r, cy + Math.sin(ang) * r]);
  }
  return pts;
}

function star4Points(cx, cy, rOuter, rInner) {
  const pts = [];
  for (let i = 0; i < 8; i++) {
    const ang = -Math.PI / 2 + i * (Math.PI / 4);
    const r = i % 2 === 0 ? rOuter : rInner;
    pts.push([cx + Math.cos(ang) * r, cy + Math.sin(ang) * r]);
  }
  return pts;
}

const SEAL_PERIMETER_STAR_INDICES = [0, 1, 5, 6, 7, 11];

// Pure-Node PNG decoder (8-bit grayscale/RGB/grayscale+alpha/RGBA, PNG filters 0..4)
function decodePng(buf) {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  for (let i = 0; i < 8; i++) {
    if (buf[i] !== sig[i]) throw new Error('Invalid PNG signature');
  }
  let pos = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  const idats = [];

  while (pos + 8 <= buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString('ascii', pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
    } else if (type === 'IDAT') {
      idats.push(data);
    } else if (type === 'IEND') {
      break;
    }
    pos += 12 + len;
  }

  if (bitDepth !== 8) {
    throw new Error(`Unsupported PNG bit depth: ${bitDepth}`);
  }
  const channels = colorType === 6 ? 4 : colorType === 2 ? 3 : colorType === 4 ? 2 : colorType === 0 ? 1 : 0;
  if (!channels) {
    throw new Error(`Unsupported PNG color type: ${colorType}`);
  }

  const raw = zlib.inflateSync(Buffer.concat(idats));
  const stride = width * channels;
  const unpacked = new Uint8Array(width * height * channels);

  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const rowIn = y * (stride + 1) + 1;
    const rowOut = y * stride;
    for (let i = 0; i < stride; i++) {
      const x = raw[rowIn + i];
      const a = i >= channels ? unpacked[rowOut + i - channels] : 0;
      const b = y > 0 ? unpacked[rowOut - stride + i] : 0;
      const c = y > 0 && i >= channels ? unpacked[rowOut - stride + i - channels] : 0;
      let val = x;
      if (filter === 1) val = (x + a) & 0xff;
      else if (filter === 2) val = (x + b) & 0xff;
      else if (filter === 3) val = (x + ((a + b) >> 1)) & 0xff;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        const pr = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
        val = (x + pr) & 0xff;
      }
      unpacked[rowOut + i] = val;
    }
  }

  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0, j = 0; i < width * height; i++) {
    const o = i * 4;
    if (channels === 4) {
      rgba[o] = unpacked[j++];
      rgba[o + 1] = unpacked[j++];
      rgba[o + 2] = unpacked[j++];
      rgba[o + 3] = unpacked[j++];
    } else if (channels === 3) {
      rgba[o] = unpacked[j++];
      rgba[o + 1] = unpacked[j++];
      rgba[o + 2] = unpacked[j++];
      rgba[o + 3] = 255;
    } else if (channels === 2) {
      const v = unpacked[j++];
      rgba[o] = v;
      rgba[o + 1] = v;
      rgba[o + 2] = v;
      rgba[o + 3] = unpacked[j++];
    } else {
      const v = unpacked[j++];
      rgba[o] = v;
      rgba[o + 1] = v;
      rgba[o + 2] = v;
      rgba[o + 3] = 255;
    }
  }
  return { width, height, data: rgba };
}

function lanczos3(x) {
  const ax = Math.abs(x);
  if (ax < 1e-8) return 1;
  if (ax >= 3) return 0;
  const px = Math.PI * ax;
  const px3 = px / 3;
  return (Math.sin(px) / px) * (Math.sin(px3) / px3);
}

// Separable 2-pass premultiplied-alpha Lanczos-3 downsampler (preserves crisp transparent edges)
function downsampleLanczos3(src, srcW, srcH, dstW, dstH) {
  const scaleX = srcW / dstW;
  const scaleY = srcH / dstH;
  const radX = Math.max(3, 3 * scaleX);
  const radY = Math.max(3, 3 * scaleY);
  const invScaleX = scaleX > 1 ? 1 / scaleX : 1;
  const invScaleY = scaleY > 1 ? 1 / scaleY : 1;

  // Pass 1: Horizontal (srcW x srcH -> dstW x srcH, Float32 premultiplied)
  const tmp = new Float32Array(dstW * srcH * 4);
  const xOffsets = new Array(dstW);
  for (let dx = 0; dx < dstW; dx++) {
    const center = (dx + 0.5) * scaleX - 0.5;
    const x0 = Math.max(0, Math.floor(center - radX));
    const x1 = Math.min(srcW - 1, Math.ceil(center + radX));
    const weights = [];
    let sum = 0;
    for (let sx = x0; sx <= x1; sx++) {
      const w = lanczos3((sx - center) * invScaleX);
      weights.push(w);
      sum += w;
    }
    const invSum = sum > 0 ? 1 / sum : 1;
    for (let i = 0; i < weights.length; i++) weights[i] *= invSum;
    xOffsets[dx] = { x0, weights };
  }

  for (let y = 0; y < srcH; y++) {
    const srcRow = y * srcW;
    const tmpRow = y * dstW;
    for (let dx = 0; dx < dstW; dx++) {
      const { x0, weights } = xOffsets[dx];
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let i = 0; i < weights.length; i++) {
        const w = weights[i];
        const off = (srcRow + x0 + i) * 4;
        const sa = src[off + 3] / 255;
        r += src[off] * sa * w;
        g += src[off + 1] * sa * w;
        b += src[off + 2] * sa * w;
        a += sa * w;
      }
      const toff = (tmpRow + dx) * 4;
      tmp[toff] = r;
      tmp[toff + 1] = g;
      tmp[toff + 2] = b;
      tmp[toff + 3] = a;
    }
  }

  // Pass 2: Vertical (dstW x srcH -> dstW x dstH, un-premultiply RGBA)
  const dst = new Uint8Array(dstW * dstH * 4);
  const yOffsets = new Array(dstH);
  for (let dy = 0; dy < dstH; dy++) {
    const center = (dy + 0.5) * scaleY - 0.5;
    const y0 = Math.max(0, Math.floor(center - radY));
    const y1 = Math.min(srcH - 1, Math.ceil(center + radY));
    const weights = [];
    let sum = 0;
    for (let sy = y0; sy <= y1; sy++) {
      const w = lanczos3((sy - center) * invScaleY);
      weights.push(w);
      sum += w;
    }
    const invSum = sum > 0 ? 1 / sum : 1;
    for (let i = 0; i < weights.length; i++) weights[i] *= invSum;
    yOffsets[dy] = { y0, weights };
  }

  for (let dy = 0; dy < dstH; dy++) {
    const { y0, weights } = yOffsets[dy];
    const dstRow = dy * dstW;
    for (let dx = 0; dx < dstW; dx++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let i = 0; i < weights.length; i++) {
        const w = weights[i];
        const toff = ((y0 + i) * dstW + dx) * 4;
        r += tmp[toff] * w;
        g += tmp[toff + 1] * w;
        b += tmp[toff + 2] * w;
        a += tmp[toff + 3] * w;
      }
      const out = (dstRow + dx) * 4;
      const clampedA = clampUnit(a);
      if (clampedA > 1e-5) {
        dst[out] = clampByte(r / clampedA);
        dst[out + 1] = clampByte(g / clampedA);
        dst[out + 2] = clampByte(b / clampedA);
      }
      dst[out + 3] = clampByte(clampedA * 255);
    }
  }
  return dst;
}

// Crisp uppercase monospace geometric vector stroke glyphs normalized to [0..1] x [0..1]
const SEAL_STROKE_GLYPHS = {
  A: [[0.08, 1, 0.5, 0], [0.5, 0, 0.92, 1], [0.22, 0.66, 0.78, 0.66]],
  B: [[0.14, 0, 0.14, 1], [0.14, 0, 0.68, 0], [0.68, 0, 0.86, 0.14], [0.86, 0.14, 0.86, 0.34], [0.86, 0.34, 0.68, 0.48], [0.14, 0.48, 0.72, 0.48], [0.72, 0.48, 0.88, 0.62], [0.88, 0.62, 0.88, 0.86], [0.88, 0.86, 0.72, 1], [0.14, 1, 0.72, 1]],
  C: [[0.86, 0.18, 0.68, 0], [0.68, 0, 0.32, 0], [0.32, 0, 0.14, 0.2], [0.14, 0.2, 0.14, 0.8], [0.14, 0.8, 0.32, 1], [0.32, 1, 0.68, 1], [0.68, 1, 0.86, 0.82]],
  D: [[0.14, 0, 0.14, 1], [0.14, 0, 0.58, 0], [0.58, 0, 0.86, 0.24], [0.86, 0.24, 0.86, 0.76], [0.86, 0.76, 0.58, 1], [0.14, 1, 0.58, 1]],
  E: [[0.16, 0, 0.16, 1], [0.16, 0, 0.86, 0], [0.16, 0.49, 0.74, 0.49], [0.16, 1, 0.86, 1]],
  F: [[0.16, 0, 0.16, 1], [0.16, 0, 0.86, 0], [0.16, 0.5, 0.72, 0.5]],
  G: [[0.86, 0.18, 0.68, 0], [0.68, 0, 0.32, 0], [0.32, 0, 0.14, 0.2], [0.14, 0.2, 0.14, 0.8], [0.14, 0.8, 0.32, 1], [0.32, 1, 0.72, 1], [0.72, 1, 0.86, 0.82], [0.86, 0.82, 0.86, 0.52], [0.54, 0.52, 0.86, 0.52]],
  H: [[0.16, 0, 0.16, 1], [0.84, 0, 0.84, 1], [0.16, 0.5, 0.84, 0.5]],
  I: [[0.22, 0, 0.78, 0], [0.5, 0, 0.5, 1], [0.22, 1, 0.78, 1]],
  J: [[0.78, 0, 0.78, 0.78], [0.78, 0.78, 0.58, 1], [0.58, 1, 0.28, 1], [0.28, 1, 0.14, 0.82]],
  K: [[0.16, 0, 0.16, 1], [0.84, 0, 0.2, 0.52], [0.36, 0.4, 0.86, 1]],
  L: [[0.18, 0, 0.18, 1], [0.18, 1, 0.86, 1]],
  M: [[0.1, 1, 0.1, 0], [0.1, 0, 0.5, 0.62], [0.5, 0.62, 0.9, 0], [0.9, 0, 0.9, 1]],
  N: [[0.16, 1, 0.16, 0], [0.16, 0, 0.84, 1], [0.84, 1, 0.84, 0]],
  O: [[0.3, 0, 0.7, 0], [0.7, 0, 0.86, 0.2], [0.86, 0.2, 0.86, 0.8], [0.86, 0.8, 0.7, 1], [0.7, 1, 0.3, 1], [0.3, 1, 0.14, 0.8], [0.14, 0.8, 0.14, 0.2], [0.14, 0.2, 0.3, 0]],
  P: [[0.16, 0, 0.16, 1], [0.16, 0, 0.68, 0], [0.68, 0, 0.86, 0.16], [0.86, 0.16, 0.86, 0.38], [0.86, 0.38, 0.68, 0.54], [0.16, 0.54, 0.68, 0.54]],
  Q: [[0.3, 0, 0.7, 0], [0.7, 0, 0.86, 0.2], [0.86, 0.2, 0.86, 0.78], [0.86, 0.78, 0.7, 0.98], [0.7, 0.98, 0.3, 0.98], [0.3, 0.98, 0.14, 0.78], [0.14, 0.78, 0.14, 0.2], [0.14, 0.2, 0.3, 0], [0.58, 0.72, 0.9, 1.02]],
  R: [[0.16, 0, 0.16, 1], [0.16, 0, 0.68, 0], [0.68, 0, 0.86, 0.16], [0.86, 0.16, 0.86, 0.36], [0.86, 0.36, 0.68, 0.52], [0.16, 0.52, 0.68, 0.52], [0.56, 0.52, 0.86, 1]],
  S: [[0.84, 0.16, 0.68, 0], [0.68, 0, 0.3, 0], [0.3, 0, 0.16, 0.16], [0.16, 0.16, 0.16, 0.34], [0.16, 0.34, 0.32, 0.48], [0.32, 0.48, 0.68, 0.52], [0.68, 0.52, 0.86, 0.66], [0.86, 0.66, 0.86, 0.84], [0.86, 0.84, 0.68, 1], [0.68, 1, 0.3, 1], [0.3, 1, 0.14, 0.84]],
  T: [[0.08, 0, 0.92, 0], [0.5, 0, 0.5, 1]],
  U: [[0.16, 0, 0.16, 0.78], [0.16, 0.78, 0.34, 1], [0.34, 1, 0.66, 1], [0.66, 1, 0.84, 0.78], [0.84, 0.78, 0.84, 0]],
  V: [[0.1, 0, 0.5, 1], [0.5, 1, 0.9, 0]],
  W: [[0.08, 0, 0.26, 1], [0.26, 1, 0.5, 0.34], [0.5, 0.34, 0.74, 1], [0.74, 1, 0.92, 0]],
  X: [[0.14, 0, 0.86, 1], [0.86, 0, 0.14, 1]],
  Y: [[0.12, 0, 0.5, 0.5], [0.88, 0, 0.5, 0.5], [0.5, 0.5, 0.5, 1]],
  Z: [[0.14, 0, 0.86, 0], [0.86, 0, 0.14, 1], [0.14, 1, 0.86, 1]],
  0: [[0.3, 0, 0.7, 0], [0.7, 0, 0.86, 0.2], [0.86, 0.2, 0.86, 0.8], [0.86, 0.8, 0.7, 1], [0.7, 1, 0.3, 1], [0.3, 1, 0.14, 0.8], [0.14, 0.8, 0.14, 0.2], [0.14, 0.2, 0.3, 0], [0.22, 0.8, 0.78, 0.2]],
  1: [[0.24, 0.22, 0.5, 0], [0.5, 0, 0.5, 1], [0.22, 1, 0.8, 1]],
  2: [[0.16, 0.2, 0.32, 0], [0.32, 0, 0.7, 0], [0.7, 0, 0.86, 0.18], [0.86, 0.18, 0.86, 0.38], [0.86, 0.38, 0.16, 1], [0.16, 1, 0.86, 1]],
  3: [[0.16, 0.14, 0.32, 0], [0.32, 0, 0.7, 0], [0.7, 0, 0.84, 0.16], [0.84, 0.16, 0.84, 0.36], [0.84, 0.36, 0.66, 0.48], [0.4, 0.48, 0.66, 0.48], [0.66, 0.48, 0.86, 0.62], [0.86, 0.62, 0.86, 0.84], [0.86, 0.84, 0.68, 1], [0.68, 1, 0.3, 1], [0.3, 1, 0.14, 0.86]],
  4: [[0.72, 1, 0.72, 0], [0.72, 0, 0.14, 0.66], [0.14, 0.66, 0.88, 0.66]],
  5: [[0.84, 0, 0.16, 0], [0.16, 0, 0.16, 0.46], [0.16, 0.46, 0.68, 0.46], [0.68, 0.46, 0.86, 0.62], [0.86, 0.62, 0.86, 0.84], [0.86, 0.84, 0.68, 1], [0.68, 1, 0.28, 1], [0.28, 1, 0.14, 0.86]],
  6: [[0.8, 0.12, 0.64, 0], [0.64, 0, 0.32, 0], [0.32, 0, 0.16, 0.22], [0.16, 0.22, 0.16, 0.82], [0.16, 0.82, 0.34, 1], [0.34, 1, 0.68, 1], [0.68, 1, 0.86, 0.82], [0.86, 0.82, 0.86, 0.62], [0.86, 0.62, 0.68, 0.46], [0.68, 0.46, 0.16, 0.46]],
  7: [[0.14, 0, 0.86, 0], [0.86, 0, 0.38, 1]],
  8: [[0.32, 0, 0.68, 0], [0.68, 0, 0.84, 0.16], [0.84, 0.16, 0.84, 0.34], [0.84, 0.34, 0.68, 0.48], [0.68, 0.48, 0.32, 0.48], [0.32, 0.48, 0.16, 0.34], [0.16, 0.34, 0.16, 0.16], [0.16, 0.16, 0.32, 0], [0.32, 0.48, 0.14, 0.64], [0.14, 0.64, 0.14, 0.84], [0.14, 0.84, 0.32, 1], [0.32, 1, 0.68, 1], [0.68, 1, 0.86, 0.84], [0.86, 0.84, 0.86, 0.64], [0.86, 0.64, 0.68, 0.48]],
  9: [[0.84, 0.52, 0.32, 0.52], [0.32, 0.52, 0.16, 0.36], [0.16, 0.36, 0.16, 0.16], [0.16, 0.16, 0.32, 0], [0.32, 0, 0.68, 0], [0.68, 0, 0.84, 0.18], [0.84, 0.18, 0.84, 0.8], [0.84, 0.8, 0.66, 1], [0.66, 1, 0.24, 1]],
  '-': [[0.18, 0.5, 0.82, 0.5]],
  '/': [[0.2, 1, 0.8, 0]],
  '&': [[0.84, 1, 0.2, 0.32], [0.2, 0.32, 0.2, 0.16], [0.2, 0.16, 0.36, 0], [0.36, 0, 0.58, 0], [0.58, 0, 0.72, 0.16], [0.72, 0.16, 0.72, 0.3], [0.72, 0.3, 0.14, 0.66], [0.14, 0.66, 0.14, 0.84], [0.14, 0.84, 0.32, 1], [0.32, 1, 0.58, 1], [0.58, 1, 0.86, 0.62]],
};

class SealCanvas {
  constructor(width, height) {
    this.width = width;
    this.height = height;
    this.data = new Uint8Array(width * height * 4);
  }

  blend(x, y, rgba, cov = 1) {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return;
    const sa = (rgba[3] / 255) * cov;
    if (sa <= 0.001) return;
    const idx = (y * this.width + x) * 4;
    if (sa >= 0.999) {
      this.data[idx] = rgba[0];
      this.data[idx + 1] = rgba[1];
      this.data[idx + 2] = rgba[2];
      this.data[idx + 3] = 255;
      return;
    }
    const da = this.data[idx + 3] / 255;
    const outA = sa + da * (1 - sa);
    if (outA <= 0) return;
    this.data[idx] = Math.round((rgba[0] * sa + this.data[idx] * da * (1 - sa)) / outA);
    this.data[idx + 1] = Math.round((rgba[1] * sa + this.data[idx + 1] * da * (1 - sa)) / outA);
    this.data[idx + 2] = Math.round((rgba[2] * sa + this.data[idx + 2] * da * (1 - sa)) / outA);
    this.data[idx + 3] = Math.round(outA * 255);
  }

  // Fast 4x vertical scanline anti-aliased polygon rasterizer (O(W*H) even for 72-vertex rosette)
  fillPolygon(points, hex, alpha = 1) {
    const col = hexToRgba(hex, alpha);
    const n = points.length;
    if (n < 3) return;
    let minY = Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < n; i++) {
      const py = points[i][1];
      if (py < minY) minY = py;
      if (py > maxY) maxY = py;
    }
    const rowStart = Math.max(0, Math.floor(minY) - 1);
    const rowEnd = Math.min(this.height - 1, Math.ceil(maxY) + 1);
    const sub = 4;
    const invSub = 1 / sub;
    const rowCov = new Float32Array(this.width);
    const xs = [];

    for (let py = rowStart; py <= rowEnd; py++) {
      rowCov.fill(0);
      let rowMinX = this.width;
      let rowMaxX = -1;
      for (let sy = 0; sy < sub; sy++) {
        const y = py + (sy + 0.5) * invSub;
        xs.length = 0;
        for (let i = 0, j = n - 1; i < n; j = i++) {
          const y0 = points[j][1];
          const y1 = points[i][1];
          if ((y0 <= y && y1 > y) || (y1 <= y && y0 > y)) {
            const t = (y - y0) / (y1 - y0);
            xs.push(points[j][0] + t * (points[i][0] - points[j][0]));
          }
        }
        if (xs.length < 2) continue;
        xs.sort((a, b) => a - b);
        for (let k = 0; k + 1 < xs.length; k += 2) {
          const xStart = xs[k];
          const xEnd = xs[k + 1];
          const ix0 = Math.max(0, Math.floor(xStart));
          const ix1 = Math.min(this.width - 1, Math.floor(xEnd));
          if (ix0 < rowMinX) rowMinX = ix0;
          if (ix1 > rowMaxX) rowMaxX = ix1;
          for (let px = ix0; px <= ix1; px++) {
            const left = Math.max(px, xStart);
            const right = Math.min(px + 1, xEnd);
            if (right > left) {
              rowCov[px] += (right - left) * invSub;
            }
          }
        }
      }
      for (let px = rowMinX; px <= rowMaxX; px++) {
        const c = rowCov[px];
        if (c > 0) this.blend(px, py, col, c > 1 ? 1 : c);
      }
    }
  }

  fillCircle(cx, cy, r, hex, alpha = 1) {
    const col = hexToRgba(hex, alpha);
    const x0 = Math.max(0, Math.floor(cx - r - 2));
    const x1 = Math.min(this.width - 1, Math.ceil(cx + r + 2));
    const y0 = Math.max(0, Math.floor(cy - r - 2));
    const y1 = Math.min(this.height - 1, Math.ceil(cy + r + 2));
    for (let py = y0; py <= y1; py++) {
      const dy = py + 0.5 - cy;
      for (let px = x0; px <= x1; px++) {
        const dx = px + 0.5 - cx;
        const d = Math.hypot(dx, dy) - r;
        if (d < 0.75) this.blend(px, py, col, clampUnit(0.5 - d));
      }
    }
  }

  strokeCircle(cx, cy, r, strokeWidth, hex, alpha = 1) {
    const col = hexToRgba(hex, alpha);
    const half = strokeWidth / 2;
    const x0 = Math.max(0, Math.floor(cx - r - half - 2));
    const x1 = Math.min(this.width - 1, Math.ceil(cx + r + half + 2));
    const y0 = Math.max(0, Math.floor(cy - r - half - 2));
    const y1 = Math.min(this.height - 1, Math.ceil(cy + r + half + 2));
    for (let py = y0; py <= y1; py++) {
      const dy = py + 0.5 - cy;
      for (let px = x0; px <= x1; px++) {
        const dx = px + 0.5 - cx;
        const d = Math.abs(Math.hypot(dx, dy) - r) - half;
        if (d < 0.75) this.blend(px, py, col, clampUnit(0.5 - d));
      }
    }
  }

  fillRoundedRect(x, y, w, h, r, hex, alpha = 1) {
    const col = hexToRgba(hex, alpha);
    const rad = Math.min(r, w / 2, h / 2);
    const cx = x + w / 2;
    const cy = y + h / 2;
    const bx = w / 2 - rad;
    const by = h / 2 - rad;
    const x0 = Math.max(0, Math.floor(x - 2));
    const x1 = Math.min(this.width - 1, Math.ceil(x + w + 2));
    const y0 = Math.max(0, Math.floor(y - 2));
    const y1 = Math.min(this.height - 1, Math.ceil(y + h + 2));
    for (let py = y0; py <= y1; py++) {
      const qy = Math.abs(py + 0.5 - cy) - by;
      for (let px = x0; px <= x1; px++) {
        const qx = Math.abs(px + 0.5 - cx) - bx;
        const d = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - rad;
        if (d < 0.75) this.blend(px, py, col, clampUnit(0.5 - d));
      }
    }
  }

  strokeRoundedRect(x, y, w, h, r, strokeWidth, hex, alpha = 1) {
    const col = hexToRgba(hex, alpha);
    const rad = Math.min(r, w / 2, h / 2);
    const cx = x + w / 2;
    const cy = y + h / 2;
    const bx = w / 2 - rad;
    const by = h / 2 - rad;
    const half = strokeWidth / 2;
    const pad = Math.ceil(half + 2);
    const x0 = Math.max(0, Math.floor(x - pad));
    const x1 = Math.min(this.width - 1, Math.ceil(x + w + pad));
    const y0 = Math.max(0, Math.floor(y - pad));
    const y1 = Math.min(this.height - 1, Math.ceil(y + h + pad));
    for (let py = y0; py <= y1; py++) {
      const qy = Math.abs(py + 0.5 - cy) - by;
      for (let px = x0; px <= x1; px++) {
        const qx = Math.abs(px + 0.5 - cx) - bx;
        const d = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - rad;
        const edge = Math.abs(d) - half;
        if (edge < 0.75) this.blend(px, py, col, clampUnit(0.5 - edge));
      }
    }
  }

  fillLine(x1, y1, x2, y2, thickness, hex, alpha = 1) {
    const col = hexToRgba(hex, alpha);
    const half = thickness / 2;
    const pad = Math.ceil(half + 2);
    const minX = Math.max(0, Math.floor(Math.min(x1, x2) - pad));
    const maxX = Math.min(this.width - 1, Math.ceil(Math.max(x1, x2) + pad));
    const minY = Math.max(0, Math.floor(Math.min(y1, y2) - pad));
    const maxY = Math.min(this.height - 1, Math.ceil(Math.max(y1, y2) + pad));
    const vx = x2 - x1;
    const vy = y2 - y1;
    const len2 = vx * vx + vy * vy || 1;
    for (let py = minY; py <= maxY; py++) {
      for (let px = minX; px <= maxX; px++) {
        const wx = px + 0.5 - x1;
        const wy = py + 0.5 - y1;
        const t = clampUnit((wx * vx + wy * vy) / len2);
        const dx = wx - vx * t;
        const dy = wy - vy * t;
        const d = Math.hypot(dx, dy) - half;
        if (d < 0.75) this.blend(px, py, col, clampUnit(0.5 - d));
      }
    }
  }

  // Area-box premultiplied alpha-composite blit with circular clip (preserves underlying surface!)
  blitImageClippedCircle(srcImg, dstX, dstY, dstW, dstH, clipCx, clipCy, clipR) {
    const xStart = Math.max(0, Math.floor(dstX));
    const xEnd = Math.min(this.width - 1, Math.ceil(dstX + dstW) - 1);
    const yStart = Math.max(0, Math.floor(dstY));
    const yEnd = Math.min(this.height - 1, Math.ceil(dstY + dstH) - 1);
    const scaleX = srcImg.width / Math.max(1e-6, dstW);
    const scaleY = srcImg.height / Math.max(1e-6, dstH);

    for (let py = yStart; py <= yEnd; py++) {
      const syA = (py - dstY) * scaleY;
      const syB = (py + 1 - dstY) * scaleY;
      const iy0 = Math.max(0, Math.floor(syA));
      const iy1 = Math.min(srcImg.height - 1, Math.ceil(syB) - 1);

      for (let px = xStart; px <= xEnd; px++) {
        const dClip = Math.hypot(px + 0.5 - clipCx, py + 0.5 - clipCy) - clipR;
        if (dClip >= 0.75) continue;
        const clipCov = clampUnit(0.5 - dClip);

        const sxA = (px - dstX) * scaleX;
        const sxB = (px + 1 - dstX) * scaleX;
        const ix0 = Math.max(0, Math.floor(sxA));
        const ix1 = Math.min(srcImg.width - 1, Math.ceil(sxB) - 1);

        let sumR = 0;
        let sumG = 0;
        let sumB = 0;
        let sumA = 0;
        let totalW = 0;

        for (let iy = iy0; iy <= iy1; iy++) {
          const wy = Math.min(iy + 1, syB) - Math.max(iy, syA);
          if (wy <= 0) continue;
          const rowBase = iy * srcImg.width;
          for (let ix = ix0; ix <= ix1; ix++) {
            const wx = Math.min(ix + 1, sxB) - Math.max(ix, sxA);
            if (wx <= 0) continue;
            const w = wx * wy;
            const si = (rowBase + ix) * 4;
            const a = srcImg.data[si + 3] / 255;
            sumR += srcImg.data[si] * a * w;
            sumG += srcImg.data[si + 1] * a * w;
            sumB += srcImg.data[si + 2] * a * w;
            sumA += a * w;
            totalW += w;
          }
        }

        if (totalW <= 0 || sumA <= 1e-4) continue;
        const avgA = clampUnit(sumA / totalW);
        const r = clampByte(sumR / sumA);
        const g = clampByte(sumG / sumA);
        const b = clampByte(sumB / sumA);
        this.blend(px, py, [r, g, b, Math.round(avgA * 255)], clipCov);
      }
    }
  }

  measureText(text, fontSize, opts = {}) {
    const str = String(text).toUpperCase();
    const charW = fontSize * (opts.aspect || 0.6);
    const tracking = fontSize * (opts.letterSpacing !== undefined ? opts.letterSpacing : 0.16);
    const advanceOf = (ch) => {
      if (ch === ' ') return charW * 0.6;
      if (ch === '·' || ch === '.') return charW * 0.45;
      return charW;
    };
    let totalW = 0;
    for (let i = 0; i < str.length; i++) {
      totalW += advanceOf(str[i]);
      if (i < str.length - 1) totalW += tracking;
    }
    return totalW;
  }

  drawText(text, x, y, fontSize, strokeWidth, hex, opts = {}) {
    const str = String(text).toUpperCase();
    const charW = fontSize * (opts.aspect || 0.6);
    const tracking = fontSize * (opts.letterSpacing !== undefined ? opts.letterSpacing : 0.16);
    const alpha = opts.alpha !== undefined ? opts.alpha : 1;
    const advanceOf = (ch) => {
      if (ch === ' ') return charW * 0.6;
      if (ch === '·' || ch === '.') return charW * 0.45;
      return charW;
    };
    const totalW = this.measureText(str, fontSize, opts);
    let cursorX = x;
    if (opts.align === 'center') cursorX = x - totalW / 2;
    else if (opts.align === 'right') cursorX = x - totalW;

    for (let i = 0; i < str.length; i++) {
      const ch = str[i];
      const adv = advanceOf(ch);
      if (ch === '·') {
        this.fillCircle(cursorX + adv * 0.5, y + fontSize * 0.5, Math.max(1.6, strokeWidth * 0.62), hex, alpha);
      } else if (ch === '.') {
        this.fillCircle(cursorX + adv * 0.5, y + fontSize * 0.92, Math.max(1.6, strokeWidth * 0.62), hex, alpha);
      } else {
        const segs = SEAL_STROKE_GLYPHS[ch];
        if (segs) {
          for (const [x1, y1, x2, y2] of segs) {
            this.fillLine(
              cursorX + x1 * adv,
              y + y1 * fontSize,
              cursorX + x2 * adv,
              y + y2 * fontSize,
              strokeWidth,
              hex,
              alpha
            );
          }
        }
      }
      cursorX += adv + tracking;
    }
    return totalW;
  }
}

const STICKER_CACHE = new Map();

function loadStickerPortrait(alterEgo) {
  const key = alterEgo === 'michele' ? 'michele' : 'mike';
  if (STICKER_CACHE.has(key)) return STICKER_CACHE.get(key);
  const stickerPath = path.join(ROOT, 'assets', `${key}-sticker.png`);
  if (!fs.existsSync(stickerPath)) {
    STICKER_CACHE.set(key, null);
    return null;
  }
  const decoded = decodePng(fs.readFileSync(stickerPath));
  const thumbSize = 384;
  const thumbRgba = downsampleLanczos3(decoded.data, decoded.width, decoded.height, thumbSize, thumbSize);
  const thumbPng = encodePng(thumbSize, thumbSize, thumbRgba);
  const entry = {
    decoded,
    dataUri: `data:image/png;base64,${thumbPng.toString('base64')}`,
  };
  STICKER_CACHE.set(key, entry);
  return entry;
}

function getSealTopLabel(palette, personaTagOverride) {
  if (personaTagOverride) {
    const tag = String(personaTagOverride).trim();
    return /^HEADHONCHO\b/i.test(tag) ? tag : `HEADHONCHO · ${tag}`;
  }
  return `HEADHONCHO · ${palette.displayName}`;
}

function renderSealPng(palette, personaTagOverride) {
  // 2x supersampled 1024x1024 -> Lanczos-3 downsample to 512x512, transparent outer canvas
  const S = 2;
  const W = 512 * S;
  const H = 512 * S;
  const cx = 256 * S;
  const cy = 256 * S;
  const c = new SealCanvas(W, H);

  const ground = palette.sealGround || palette.bg0;
  const surface = palette.sealSurface || palette.bg1;
  const ink = palette.sealInk || palette.ink;
  const accent = palette.sealAccent || palette.accent;
  const accent2 = palette.sealAccent2 || palette.gold;
  const ribbonFill = palette.sealRibbonFill || palette.accent;
  const rimOutline = palette.sealRimOutline || palette.ink;
  const rimOutlineAlpha = palette.sealRimOutlineAlpha !== undefined ? palette.sealRimOutlineAlpha : 0.25;

  // 1. Outer 36-tooth serrated tax-stamp rosette (rOuter=238, rInner=222, toothDepth=16)
  c.fillPolygon(rosettePoints(cx, cy, 238 * S, 36, 16 * S), accent);

  // 2. Verification ring band: ground r=210, outer accent ring r=203 (5px), inner hairline r=182 (2.5px)
  c.fillCircle(cx, cy, 210 * S, ground);
  c.strokeCircle(cx, cy, 203 * S, 5 * S, accent2);
  c.strokeCircle(cx, cy, 182 * S, 2.5 * S, accent);

  // 3. 6 perimeter 4-point stars along open left/right arcs at r=192.5 (zero pill clipping)
  for (const i of SEAL_PERIMETER_STAR_INDICES) {
    const ang = i * ((Math.PI * 2) / 12);
    const sx = cx + Math.cos(ang) * (192.5 * S);
    const sy = cy + Math.sin(ang) * (192.5 * S);
    const starCol = i === 0 || i === 6 ? accent2 : accent;
    c.fillPolygon(star4Points(sx, sy, 8.0 * S, 2.8 * S), starCol);
  }

  // 4. Centerpiece circular portrait medallion: surface fill r=156, clipped sticker r=150
  const medCy = 256 * S;
  c.fillCircle(cx, medCy, 156 * S, surface);

  const sticker = loadStickerPortrait(palette.alterEgo);
  if (sticker && sticker.decoded) {
    const charSize = 286 * S;
    const px = cx - charSize / 2;
    const py = medCy - charSize / 2 + 4 * S;
    c.blitImageClippedCircle(sticker.decoded, px, py, charSize, charSize, cx, medCy, 150 * S);
  }

  // Crisp 4.5px primary-accent outer rim + subtle 1.5px inner hairline
  c.strokeCircle(cx, medCy, 156 * S, 4.5 * S, accent);
  c.strokeCircle(cx, medCy, 149 * S, 1.5 * S, rimOutline, rimOutlineAlpha);

  // 5. Top Identity Pill: x=103..409 (w=306, h=40, rx=20), y=54..94
  const topW = 306 * S;
  const topH = 40 * S;
  const topX = 103 * S;
  const topY = 54 * S;
  c.fillRoundedRect(topX, topY, topW, topH, 20 * S, ground);
  c.strokeRoundedRect(topX, topY, topW, topH, 20 * S, 3 * S, accent);

  const topLabel = getSealTopLabel(palette, personaTagOverride);
  const topFontSize = (topLabel.length > 26 ? 12.2 : 13.4) * S;
  const topStroke = (topLabel.length > 26 ? 2.0 : 2.15) * S;
  c.drawText(topLabel, cx, topY + (topH - topFontSize) / 2, topFontSize, topStroke, ink, {
    align: 'center',
    aspect: 0.6,
    letterSpacing: topLabel.length > 26 ? 0.14 : 0.17,
  });

  // 6. Bottom Verification Ribbon Pill: x=100..412 (w=312, h=44, rx=22), y=406..450
  const botW = 312 * S;
  const botH = 44 * S;
  const botX = 100 * S;
  const botY = 406 * S;
  c.fillRoundedRect(botX, botY, botW, botH, 22 * S, ribbonFill);
  c.strokeRoundedRect(botX, botY, botW, botH, 22 * S, 3.5 * S, ground);

  const botLabel = '3-GATE VERIFIED';
  const botFontSize = 14.5 * S;
  const botStroke = 2.35 * S;
  const botOpts = { aspect: 0.6, letterSpacing: 0.18 };
  const labelW = c.measureText(botLabel, botFontSize, botOpts);
  const checkW = 14 * S;
  const starW = 14 * S;
  const gap = 11 * S;
  const totalW = checkW + gap + labelW + gap + starW;
  const startX = cx - totalW / 2;
  const midY = botY + botH / 2;

  // Geometric vector checkmark (left) in #FFFFFF
  const ckX = startX;
  c.fillLine(ckX, midY + 1 * S, ckX + 4.5 * S, midY + 5.5 * S, 2.8 * S, '#FFFFFF');
  c.fillLine(ckX + 4.5 * S, midY + 5.5 * S, ckX + 13 * S, midY - 5.5 * S, 2.8 * S, '#FFFFFF');

  // Centered bold uppercase monospace verification label in #FFFFFF
  const textX = startX + checkW + gap;
  c.drawText(botLabel, textX, midY - botFontSize / 2, botFontSize, botStroke, '#FFFFFF', botOpts);

  // Geometric vector 4-point star (right) in #FFFFFF
  const starCx = textX + labelW + gap + starW / 2;
  c.fillPolygon(star4Points(starCx, midY, 7.2 * S, 2.5 * S), '#FFFFFF');

  const downsampled = downsampleLanczos3(c.data, W, H, 512, 512);
  return encodePng(512, 512, downsampled);
}

// ---------------------------------------------------------------------------
// 4. Standards-Compliant PNG & Multi-Size Windows ICO Encoders
// ---------------------------------------------------------------------------

const CRC32_TABLE = (() => {
  const tbl = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    tbl[n] = c >>> 0;
  }
  return tbl;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC32_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makePngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc(height * (stride + 1));
  for (let y = 0; y < height; y++) {
    const dstRow = y * (stride + 1);
    const srcRow = y * stride;
    raw[dstRow] = 1; // Sub filter
    for (let x = 0; x < stride; x++) {
      const left = x >= 4 ? rgba[srcRow + x - 4] : 0;
      raw[dstRow + 1 + x] = (rgba[srcRow + x] - left) & 0xff;
    }
  }

  const compressed = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    makePngChunk('IHDR', ihdr),
    makePngChunk('IDAT', compressed),
    makePngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function encodeIcoDib(size, rgba) {
  const headerSize = 40;
  const xorSize = size * size * 4;
  const andRowStride = Math.ceil(size / 32) * 4;
  const andSize = andRowStride * size;
  const buf = Buffer.alloc(headerSize + xorSize + andSize);

  buf.writeUInt32LE(headerSize, 0);
  buf.writeInt32LE(size, 4);
  buf.writeInt32LE(size * 2, 8);
  buf.writeUInt16LE(1, 12);
  buf.writeUInt16LE(32, 14);
  buf.writeUInt32LE(0, 16);
  buf.writeUInt32LE(xorSize + andSize, 20);

  let pos = headerSize;
  for (let y = size - 1; y >= 0; y--) {
    for (let x = 0; x < size; x++) {
      const src = (y * size + x) * 4;
      buf[pos++] = rgba[src + 2];
      buf[pos++] = rgba[src + 1];
      buf[pos++] = rgba[src];
      buf[pos++] = rgba[src + 3];
    }
  }

  const andBase = headerSize + xorSize;
  for (let y = size - 1; y >= 0; y--) {
    const maskRow = andBase + (size - 1 - y) * andRowStride;
    for (let x = 0; x < size; x++) {
      const alpha = rgba[(y * size + x) * 4 + 3];
      if (alpha < 128) {
        buf[maskRow + (x >> 3)] |= 0x80 >> (x & 7);
      }
    }
  }
  return buf;
}

function encodeIco(frames) {
  const count = frames.length;
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(count, 4);

  const dirEntries = [];
  const payloads = [];
  let offset = 6 + count * 16;

  for (const frame of frames) {
    const payload = frame.size >= 256 ? frame.png : encodeIcoDib(frame.size, frame.rgba);
    const entry = Buffer.alloc(16);
    entry[0] = frame.size >= 256 ? 0 : frame.size;
    entry[1] = frame.size >= 256 ? 0 : frame.size;
    entry[2] = 0;
    entry[3] = 0;
    entry.writeUInt16LE(1, 4);
    entry.writeUInt16LE(32, 6);
    entry.writeUInt32LE(payload.length, 8);
    entry.writeUInt32LE(offset, 12);

    dirEntries.push(entry);
    payloads.push(payload);
    offset += payload.length;
  }

  return Buffer.concat([header, ...dirEntries, ...payloads]);
}

// ---------------------------------------------------------------------------
// 5. XML Escaping, Cross-OS Font Stacks & Crisp Vector SVG Builders
// ---------------------------------------------------------------------------

const FONT_SERIF = "'Didot', 'Bodoni MT', 'Playfair Display', Georgia, 'Times New Roman', serif";
const FONT_SANS =
  "Inter, 'SF Pro Text', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Liberation Sans', 'DejaVu Sans', sans-serif";
const FONT_MONO = "'SFMono-Regular', Menlo, Consolas, 'Liberation Mono', 'DejaVu Sans Mono', monospace";

function escapeXmlText(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeXmlAttr(value) {
  return escapeXmlText(value)
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function assertSafeXmlComment(value) {
  const str = String(value == null ? '' : value);
  if (str.includes('--') || str.endsWith('-') || str.trimEnd().endsWith('-')) {
    throw new Error('Invalid XML comment content: "--" and trailing "-" are forbidden in XML comments');
  }
  return str;
}

function escapeXmlComment(value) {
  return assertSafeXmlComment(value);
}

function formatXmlComment(value) {
  const safe = assertSafeXmlComment(value);
  return `<!-- ${safe} -->`;
}

const NORTH_STAR_24 =
  'M12 1 C13.5 8.5 15.5 10.5 21.5 12 C15.5 13.5 13.5 15.5 12 23 C10.5 15.5 8.5 13.5 2.5 12 C8.5 10.5 10.5 8.5 12 1 Z';

function buildLogoSvg(palette, cPathD, crestPathD, starPathD, subtitleOverride) {
  const subtitle = subtitleOverride || palette.pairSubtitle;
  const gradId = `hh-bg-${palette.id}`;
  const safeGradId = escapeXmlAttr(gradId);
  const safeAriaLabel = escapeXmlAttr(`HeadHoncho — ${subtitle}`);
  const safeTitle = escapeXmlText(`HeadHoncho (${palette.displayName} · ${palette.theme})`);
  const safeSubtitle = escapeXmlText(subtitle);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 540 132" width="540" height="132" role="img" aria-label="${safeAriaLabel}">
  <title>${safeTitle}</title>
  <defs>
    <linearGradient id="${safeGradId}" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="${escapeXmlAttr(palette.bg0)}" />
      <stop offset="100%" stop-color="${escapeXmlAttr(palette.bg1)}" />
    </linearGradient>
  </defs>
  <rect x="2" y="2" width="536" height="128" rx="18" fill="url(#${safeGradId})" stroke="${escapeXmlAttr(palette.border)}" stroke-width="2" />
  <rect x="20" y="20" width="92" height="92" rx="22" fill="${escapeXmlAttr(palette.panel)}" stroke="${escapeXmlAttr(palette.border)}" stroke-width="1.5" />
  <g transform="translate(20, 20) scale(0.0898)">
    <path d="${escapeXmlAttr(crestPathD)}" fill="${escapeXmlAttr(palette.accent)}" opacity="0.92" />
    <path d="${escapeXmlAttr(cPathD)}" fill="${escapeXmlAttr(palette.ink)}" />
    <path d="${escapeXmlAttr(starPathD)}" fill="${escapeXmlAttr(palette.gold)}" />
  </g>
  <text x="132" y="64" fill="${escapeXmlAttr(palette.ink)}" font-family="${FONT_SERIF}" font-size="44" font-weight="700" letter-spacing="-0.6">HeadHoncho</text>
  <g transform="translate(394, 34) scale(1.1)">
    <path d="${NORTH_STAR_24}" fill="${escapeXmlAttr(palette.gold)}" />
  </g>
  <line x1="132" y1="78" x2="512" y2="78" stroke="${escapeXmlAttr(palette.accent)}" stroke-width="1.5" stroke-opacity="0.75" />
  <text x="132" y="100" fill="${escapeXmlAttr(palette.inkMuted)}" font-family="${FONT_SANS}" font-size="11" font-weight="600" letter-spacing="1.4">${safeSubtitle}</text>
  <text x="512" y="100" text-anchor="end" fill="${escapeXmlAttr(palette.accent)}" font-family="${FONT_SERIF}" font-size="12" font-weight="700" letter-spacing="0.8">Crew✦</text>
</svg>
`;
}

function buildBadgeSvg(palette, labelOverride) {
  const capLabel =
    labelOverride ||
    (palette.alterEgo === 'michele' ? 'HEADHONCHO · MICHELE' : 'HEADHONCHO · MIKE');
  const safeAriaLabel = escapeXmlAttr(`${capLabel} — CHARTER-ALIGNED · DECISIVE · ACCOUNTABLE`);
  const safeTitle = escapeXmlText(`${capLabel} · Governance Gates Badge (${palette.theme})`);
  const safeCapLabel = escapeXmlText(capLabel);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 44" width="600" height="44" role="img" aria-label="${safeAriaLabel}">
  <title>${safeTitle}</title>
  <rect x="1" y="1" width="598" height="42" rx="8" fill="${escapeXmlAttr(palette.panel)}" stroke="${escapeXmlAttr(palette.border)}" stroke-width="1.5" />
  <path d="M9 1 H212 V43 H9 Q1 43 1 35 V9 Q1 1 9 1 Z" fill="${escapeXmlAttr(palette.capBg)}" />
  <g transform="translate(13, 12) scale(0.82)">
    <path d="${NORTH_STAR_24}" fill="${escapeXmlAttr(palette.gold)}" />
  </g>
  <text x="38" y="26" fill="${escapeXmlAttr(palette.capFg)}" font-family="${FONT_SANS}" font-size="10.8" font-weight="700" letter-spacing="1.0">${safeCapLabel}</text>
  <text x="406" y="26" text-anchor="middle" fill="${escapeXmlAttr(palette.ink)}" font-family="${FONT_SANS}" font-size="10.8" font-weight="700" letter-spacing="1.0">CHARTER-ALIGNED · DECISIVE · ACCOUNTABLE</text>
</svg>
`;
}

function pointsToSvgAttr(pts) {
  return pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
}

function buildSealSvg(palette, _cPathD, _crestPathD, _starPathD, personaTagOverride) {
  const topLabel = getSealTopLabel(palette, personaTagOverride);
  const ground = palette.sealGround || palette.bg0;
  const surface = palette.sealSurface || palette.bg1;
  const ink = palette.sealInk || palette.ink;
  const accent = palette.sealAccent || palette.accent;
  const accent2 = palette.sealAccent2 || palette.gold;
  const ribbonFill = palette.sealRibbonFill || palette.accent;
  const rimOutline = palette.sealRimOutline || palette.ink;
  const rimOutlineAlpha = palette.sealRimOutlineAlpha !== undefined ? palette.sealRimOutlineAlpha : 0.25;

  const clipId = `hh-seal-clip-${String(palette.id || 'mike-light').replace(/[^a-zA-Z0-9_-]/g, '-')}`;
  const safeClipId = escapeXmlAttr(clipId);
  const safeAriaLabel = escapeXmlAttr(`${topLabel} — 512x512 3-Gate Verification Seal (${palette.theme})`);
  const safeTitle = escapeXmlText(`${topLabel} Verification Seal — 3-Gate Verified (${palette.theme})`);
  const safeTopLabel = escapeXmlText(topLabel);

  const rosetteAttr = pointsToSvgAttr(rosettePoints(256, 256, 238, 36, 16));
  const starElements = SEAL_PERIMETER_STAR_INDICES.map((i) => {
    const ang = i * ((Math.PI * 2) / 12);
    const sx = 256 + Math.cos(ang) * 192.5;
    const sy = 256 + Math.sin(ang) * 192.5;
    const col = i === 0 || i === 6 ? accent2 : accent;
    return `  <polygon points="${pointsToSvgAttr(star4Points(sx, sy, 8.0, 2.8))}" fill="${escapeXmlAttr(col)}" />`;
  }).join('\n');

  const sticker = loadStickerPortrait(palette.alterEgo);
  const portraitEl =
    sticker && sticker.dataUri
      ? `  <g clip-path="url(#${safeClipId})">\n    <image href="${sticker.dataUri}" x="113" y="117" width="286" height="286" preserveAspectRatio="xMidYMid meet" />\n  </g>\n`
      : '';

  const topFontSize = topLabel.length > 26 ? '13.2' : '14.4';
  const topLetterSpacing = topLabel.length > 26 ? '0.35' : '0.6';
  const rightStarAttr = pointsToSvgAttr(star4Points(357, 428, 7.2, 2.5));

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512" role="img" aria-label="${safeAriaLabel}">
  <title>${safeTitle}</title>
  <defs>
    <clipPath id="${safeClipId}">
      <circle cx="256" cy="256" r="150" />
    </clipPath>
  </defs>
  <polygon points="${rosetteAttr}" fill="${escapeXmlAttr(accent)}" />
  <circle cx="256" cy="256" r="210" fill="${escapeXmlAttr(ground)}" />
  <circle cx="256" cy="256" r="203" fill="none" stroke="${escapeXmlAttr(accent2)}" stroke-width="5" />
  <circle cx="256" cy="256" r="182" fill="none" stroke="${escapeXmlAttr(accent)}" stroke-width="2.5" />
${starElements}
  <circle cx="256" cy="256" r="156" fill="${escapeXmlAttr(surface)}" />
${portraitEl}  <circle cx="256" cy="256" r="156" fill="none" stroke="${escapeXmlAttr(accent)}" stroke-width="4.5" />
  <circle cx="256" cy="256" r="149" fill="none" stroke="${escapeXmlAttr(rimOutline)}" stroke-opacity="${rimOutlineAlpha}" stroke-width="1.5" />
  <rect x="103" y="54" width="306" height="40" rx="20" fill="${escapeXmlAttr(ground)}" stroke="${escapeXmlAttr(accent)}" stroke-width="3" />
  <text x="256" y="79" text-anchor="middle" fill="${escapeXmlAttr(ink)}" font-family="${FONT_MONO}" font-size="${topFontSize}" font-weight="700" letter-spacing="${topLetterSpacing}">${safeTopLabel}</text>
  <rect x="100" y="406" width="312" height="44" rx="22" fill="${escapeXmlAttr(ribbonFill)}" stroke="${escapeXmlAttr(ground)}" stroke-width="3.5" />
  <path d="M 149,429 L 153.5,433.5 L 162,422.5" fill="none" stroke="#FFFFFF" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" />
  <text x="256" y="433.5" text-anchor="middle" fill="#FFFFFF" font-family="${FONT_MONO}" font-size="16" font-weight="700" letter-spacing="1.0">3-GATE VERIFIED</text>
  <polygon points="${rightStarAttr}" fill="#FFFFFF" />
</svg>
`;
}

function buildAlterEgoEmblemSvg(palette, cPathD, crestPathD, starPathD) {
  const gradId = `hh-emblem-${palette.id}`;
  const safeGradId = escapeXmlAttr(gradId);
  const subtitle = palette.alterEgo === 'michele' ? 'MICHELE · C✦' : 'MICHAEL · C✦';
  const safeAriaLabel = escapeXmlAttr(`HeadHoncho — ${palette.displayName} (${palette.theme})`);
  const safeTitle = escapeXmlText(`HeadHoncho — ${palette.displayName} (${palette.theme})`);
  const safeSubtitle = escapeXmlText(subtitle);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256" width="256" height="256" role="img" aria-label="${safeAriaLabel}">
  <title>${safeTitle}</title>
  <defs>
    <linearGradient id="${safeGradId}" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="${escapeXmlAttr(palette.bg0)}" />
      <stop offset="100%" stop-color="${escapeXmlAttr(palette.bg1)}" />
    </linearGradient>
  </defs>
  <rect x="8" y="8" width="240" height="240" rx="54" fill="url(#${safeGradId})" stroke="${escapeXmlAttr(palette.accent)}" stroke-width="3" />
  <rect x="18" y="18" width="220" height="220" rx="46" fill="none" stroke="${escapeXmlAttr(palette.border)}" stroke-width="1.2" />
  <g transform="translate(22, 14) scale(0.207)">
    <path d="${escapeXmlAttr(crestPathD)}" fill="${escapeXmlAttr(palette.accent)}" opacity="0.92" />
    <path d="${escapeXmlAttr(cPathD)}" fill="${escapeXmlAttr(palette.ink)}" />
    <path d="${escapeXmlAttr(starPathD)}" fill="${escapeXmlAttr(palette.gold)}" />
  </g>
  <text x="128" y="232" text-anchor="middle" fill="${escapeXmlAttr(palette.inkMuted)}" font-family="${FONT_SERIF}" font-size="11.5" font-weight="700" letter-spacing="2.2">${safeSubtitle}</text>
</svg>
`;
}

// ---------------------------------------------------------------------------
// 6. Safe Output Guard, Portrait Preservation & Main Asset Builders
// ---------------------------------------------------------------------------

const PROTECTED_RASTER_PATTERNS = [
  /^assets\/logo(?:-dark)?\.png$/i,
  /^assets\/mike(?:-[a-z0-9-]+)?\.png$/i,
  /^assets\/michele(?:-[a-z0-9-]+)?\.png$/i,
  /^assets\/hero-dual(?:-[a-z0-9-]+)?\.png$/i,
  /^assets\/icons\/[^/]+\.png$/i,
];

function isProtectedRasterPath(relPath) {
  const normalized = String(relPath == null ? '' : relPath).replace(/\\/g, '/');
  return PROTECTED_RASTER_PATTERNS.some((re) => re.test(normalized));
}

function assertSafeTarget(filePath) {
  const resolved = path.resolve(filePath);
  const segs = resolved.split(path.sep).map((s) => s.toLowerCase());
  if (segs.includes('.ai-audit') || segs.includes('.git') || segs.includes('.crew.json')) {
    throw new Error(`Refused to write visual asset to protected path: ${filePath}`);
  }
  if (fs.existsSync(resolved) && fs.lstatSync(resolved).isSymbolicLink()) {
    throw new Error(`Refused to overwrite symlinked asset path: ${filePath}`);
  }
  return resolved;
}

function writeFileAtomic(filePath, content) {
  const dest = assertSafeTarget(filePath);
  const dir = path.dirname(dest);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = path.join(
    dir,
    `.${path.basename(dest)}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`
  );
  try {
    fs.writeFileSync(tmpPath, content, { flag: 'wx' });
    assertSafeTarget(dest);
    fs.renameSync(tmpPath, dest);
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch (_) {
      // best-effort temp cleanup
    }
    throw err;
  }
}

function buildGeometry() {
  const starCenter = [764, 738];
  const cPoly = buildDidotCPolygon(false);
  const cPolySmall = buildDidotCPolygon(true);
  const starPoly = buildNorthStarPolygon(starCenter[0], starCenter[1], 216);
  const starPolySmall = buildNorthStarPolygon(756, 730, 250);
  const mikeCrest = buildExecutiveCrestPolygon('mike');
  const micheleCrest = buildExecutiveCrestPolygon('michele');

  return {
    starCenter,
    cPoly,
    cPolySmall,
    starPoly,
    starPolySmall,
    mikeCrest,
    micheleCrest,
    cPathD: polygonToSvgPath(cPoly),
    starPathD: polygonToSvgPath(starPoly),
    mikeCrestPathD: polygonToSvgPath(mikeCrest),
    micheleCrestPathD: polygonToSvgPath(micheleCrest),
  };
}

function buildSvgOutputEntries(geom = buildGeometry()) {
  const { cPathD, starPathD, mikeCrestPathD, micheleCrestPathD } = geom;
  return [
    // Logos (Light & Dark — default to Mandate Mike)
    ['assets/logo.svg', Buffer.from(buildLogoSvg(PALETTES.mikeLight, cPathD, mikeCrestPathD, starPathD, 'MANDATE MIKE · ACTING CEO ↔ CHIEF OF STAFF'), 'utf8')],
    ['assets/logo-dark.svg', Buffer.from(buildLogoSvg(PALETTES.mikeDark, cPathD, mikeCrestPathD, starPathD, 'MANDATE MIKE · WALNUT & BRASS'), 'utf8')],

    // Badges (Default -> Mandate Mike, plus Mike & Michele variants — Light & Dark)
    ['assets/badge.svg', Buffer.from(buildBadgeSvg(PALETTES.mikeLight, 'HEADHONCHO · MIKE'), 'utf8')],
    ['assets/badge-dark.svg', Buffer.from(buildBadgeSvg(PALETTES.mikeDark, 'HEADHONCHO · MIKE'), 'utf8')],
    ['assets/badge-mike.svg', Buffer.from(buildBadgeSvg(PALETTES.mikeLight, 'HEADHONCHO · MIKE'), 'utf8')],
    ['assets/badge-mike-dark.svg', Buffer.from(buildBadgeSvg(PALETTES.mikeDark, 'HEADHONCHO · MIKE'), 'utf8')],
    ['assets/badge-michele.svg', Buffer.from(buildBadgeSvg(PALETTES.micheleLight, 'HEADHONCHO · MICHELE'), 'utf8')],
    ['assets/badge-michele-dark.svg', Buffer.from(buildBadgeSvg(PALETTES.micheleDark, 'HEADHONCHO · MICHELE'), 'utf8')],

    // Seals (Light-identity default -> Mandate Mike + explicit -light/-dark + Mike & Michele twins)
    ['assets/seal.svg', Buffer.from(buildSealSvg(PALETTES.mikeLight, cPathD, mikeCrestPathD, starPathD, 'MANDATE MIKE'), 'utf8')],
    ['assets/seal-light.svg', Buffer.from(buildSealSvg(PALETTES.mikeLight, cPathD, mikeCrestPathD, starPathD, 'MANDATE MIKE'), 'utf8')],
    ['assets/seal-dark.svg', Buffer.from(buildSealSvg(PALETTES.mikeDark, cPathD, mikeCrestPathD, starPathD, 'MANDATE MIKE'), 'utf8')],
    ['assets/seal-mike.svg', Buffer.from(buildSealSvg(PALETTES.mikeLight, cPathD, mikeCrestPathD, starPathD, 'MANDATE MIKE'), 'utf8')],
    ['assets/seal-mike-light.svg', Buffer.from(buildSealSvg(PALETTES.mikeLight, cPathD, mikeCrestPathD, starPathD, 'MANDATE MIKE'), 'utf8')],
    ['assets/seal-mike-dark.svg', Buffer.from(buildSealSvg(PALETTES.mikeDark, cPathD, mikeCrestPathD, starPathD, 'MANDATE MIKE'), 'utf8')],
    ['assets/seal-michele.svg', Buffer.from(buildSealSvg(PALETTES.micheleLight, cPathD, micheleCrestPathD, starPathD, 'MANDATE MICHELE'), 'utf8')],
    ['assets/seal-michele-light.svg', Buffer.from(buildSealSvg(PALETTES.micheleLight, cPathD, micheleCrestPathD, starPathD, 'MANDATE MICHELE'), 'utf8')],
    ['assets/seal-michele-dark.svg', Buffer.from(buildSealSvg(PALETTES.micheleDark, cPathD, micheleCrestPathD, starPathD, 'MANDATE MICHELE'), 'utf8')],

    // Alter-Ego Emblems (Mike & Michele — Light & Dark)
    ['assets/mike.svg', Buffer.from(buildAlterEgoEmblemSvg(PALETTES.mikeLight, cPathD, mikeCrestPathD, starPathD), 'utf8')],
    ['assets/mike-dark.svg', Buffer.from(buildAlterEgoEmblemSvg(PALETTES.mikeDark, cPathD, mikeCrestPathD, starPathD), 'utf8')],
    ['assets/michele.svg', Buffer.from(buildAlterEgoEmblemSvg(PALETTES.micheleLight, cPathD, micheleCrestPathD, starPathD), 'utf8')],
    ['assets/michele-dark.svg', Buffer.from(buildAlterEgoEmblemSvg(PALETTES.micheleDark, cPathD, micheleCrestPathD, starPathD), 'utf8')],
  ];
}

function buildSvgAssets(rootDir = ROOT) {
  const entries = buildSvgOutputEntries();
  const written = [];
  for (const [relPath, buf] of entries) {
    writeFileAtomic(path.join(rootDir, relPath), buf);
    written.push({ path: relPath, bytes: buf.length });
  }
  return written;
}

function buildAllAssets(rootDir = ROOT, options = {}) {
  if (options && options.svgOnly) {
    return buildSvgAssets(rootDir);
  }
  const overwriteRasters = Boolean(options && options.overwriteRasters);
  const assetsDir = path.join(rootDir, 'assets');
  const iconsDir = path.join(assetsDir, 'icons');
  fs.mkdirSync(iconsDir, { recursive: true });

  const geom = buildGeometry();
  const {
    starCenter,
    cPoly,
    cPolySmall,
    starPoly,
    starPolySmall,
    mikeCrest,
    micheleCrest,
  } = geom;

  // Rasterize 1024px primary master (Boardroom Ivory Light) & 512px alter-ego masters
  const mikeLight1024 = renderEmblemRgba(
    1024,
    PALETTES.mikeLight,
    cPoly,
    mikeCrest,
    starPoly,
    starCenter,
    true,
    2
  );
  const mikeLight512 = downsampleRgba(mikeLight1024, 1024, 512);
  const mikeDark512 = renderEmblemRgba(
    512,
    PALETTES.mikeDark,
    cPoly,
    mikeCrest,
    starPoly,
    starCenter,
    true,
    4
  );
  const micheleLight512 = renderEmblemRgba(
    512,
    PALETTES.micheleLight,
    cPoly,
    micheleCrest,
    starPoly,
    starCenter,
    true,
    4
  );
  const micheleDark512 = renderEmblemRgba(
    512,
    PALETTES.micheleDark,
    cPoly,
    micheleCrest,
    starPoly,
    starCenter,
    true,
    4
  );

  // Optical <=32px master for crisp favicon legibility
  const smallMaster256 = renderEmblemRgba(
    256,
    PALETTES.mikeLight,
    cPolySmall,
    mikeCrest,
    starPolySmall,
    [756, 730],
    false,
    4
  );

  const rgba16 = downsampleRgba(smallMaster256, 256, 16);
  const rgba32 = downsampleRgba(smallMaster256, 256, 32);
  const rgba48 = downsampleRgba(mikeLight512, 512, 48);
  const rgba64 = downsampleRgba(mikeLight512, 512, 64);
  const rgba128 = downsampleRgba(mikeLight512, 512, 128);
  const rgba180 = downsampleRgba(mikeLight512, 512, 180);
  const rgba192 = downsampleRgba(mikeLight512, 512, 192);
  const rgba256 = downsampleRgba(mikeLight512, 512, 256);

  // Composite emblem sizes for logos and badges
  const mikeLight96 = downsampleRgba(mikeLight512, 512, 96);
  const mikeDark96 = downsampleRgba(mikeDark512, 512, 96);
  const mikeLight28 = downsampleRgba(mikeLight512, 512, 28);
  const mikeDark28 = downsampleRgba(mikeDark512, 512, 28);
  const micheleLight28 = downsampleRgba(micheleLight512, 512, 28);
  const micheleDark28 = downsampleRgba(micheleDark512, 512, 28);

  // Encode icon suite PNGs
  const png16 = encodePng(16, 16, rgba16);
  const png32 = encodePng(32, 32, rgba32);
  const png48 = encodePng(48, 48, rgba48);
  const png180 = encodePng(180, 180, rgba180);
  const png192 = encodePng(192, 192, rgba192);
  const png256 = encodePng(256, 256, rgba256);
  const png512 = encodePng(512, 512, mikeLight512);
  const png1024 = encodePng(1024, 1024, mikeLight1024);

  const pngMikeDark512 = encodePng(512, 512, mikeDark512);
  const pngMicheleLight512 = encodePng(512, 512, micheleLight512);
  const pngMicheleDark512 = encodePng(512, 512, micheleDark512);

  // Multi-resolution Windows/Web ICO (16, 32, 48, 64, 128, 256px)
  const icoBuf = encodeIco([
    { size: 16, rgba: rgba16, png: png16 },
    { size: 32, rgba: rgba32, png: png32 },
    { size: 48, rgba: rgba48, png: png48 },
    { size: 64, rgba: rgba64 },
    { size: 128, rgba: rgba128 },
    { size: 256, rgba: rgba256, png: png256 },
  ]);

  // Composite PNGs for logos, badges, seals
  const logoLightPng = renderLogoPng(PALETTES.mikeLight, mikeLight96);
  const logoDarkPng = renderLogoPng(PALETTES.mikeDark, mikeDark96);

  const badgeLightPng = renderBadgePng(PALETTES.mikeLight, mikeLight28);
  const badgeDarkPng = renderBadgePng(PALETTES.mikeDark, mikeDark28);
  const badgeMikeLightPng = renderBadgePng(PALETTES.mikeLight, mikeLight28);
  const badgeMikeDarkPng = renderBadgePng(PALETTES.mikeDark, mikeDark28);
  const badgeMicheleLightPng = renderBadgePng(PALETTES.micheleLight, micheleLight28);
  const badgeMicheleDarkPng = renderBadgePng(PALETTES.micheleDark, micheleDark28);

  const sealMikeLightPng = renderSealPng(PALETTES.mikeLight);
  const sealMikeDarkPng = renderSealPng(PALETTES.mikeDark);
  const sealMicheleLightPng = renderSealPng(PALETTES.micheleLight);
  const sealMicheleDarkPng = renderSealPng(PALETTES.micheleDark);

  const outputs = [
    ...buildSvgOutputEntries(geom),

    // Composite PNGs (Logos, Badges, Seals — Light-identity default + explicit -light/-dark twins)
    ['assets/logo.png', logoLightPng],
    ['assets/logo-dark.png', logoDarkPng],
    ['assets/badge.png', badgeLightPng],
    ['assets/badge-dark.png', badgeDarkPng],
    ['assets/badge-mike.png', badgeMikeLightPng],
    ['assets/badge-mike-dark.png', badgeMikeDarkPng],
    ['assets/badge-michele.png', badgeMicheleLightPng],
    ['assets/badge-michele-dark.png', badgeMicheleDarkPng],
    ['assets/seal.png', sealMikeLightPng],
    ['assets/seal-light.png', sealMikeLightPng],
    ['assets/seal-dark.png', sealMikeDarkPng],
    ['assets/seal-mike.png', sealMikeLightPng],
    ['assets/seal-mike-light.png', sealMikeLightPng],
    ['assets/seal-mike-dark.png', sealMikeDarkPng],
    ['assets/seal-michele.png', sealMicheleLightPng],
    ['assets/seal-michele-light.png', sealMicheleLightPng],
    ['assets/seal-michele-dark.png', sealMicheleDarkPng],

    // Alter-Ego Emblems (protected when custom comic-ink portraits exist)
    ['assets/mike.png', png512],
    ['assets/mike-dark.png', pngMikeDark512],
    ['assets/michele.png', pngMicheleLight512],
    ['assets/michele-dark.png', pngMicheleDark512],

    // Raster PNG Icon Suite (protected when custom comic-ink icons exist)
    ['assets/icons/favicon-16x16.png', png16],
    ['assets/icons/favicon-32x32.png', png32],
    ['assets/icons/favicon-48x48.png', png48],
    ['assets/icons/apple-touch-icon.png', png180],
    ['assets/icons/icon-192.png', png192],
    ['assets/icons/icon-512.png', png512],
    ['assets/icons/icon-1024.png', png1024],

    // Multi-size Windows/Web ICO Favicons
    ['assets/favicon.ico', icoBuf],
    ['favicon.ico', icoBuf],
  ];

  const written = [];
  for (const [relPath, buf] of outputs) {
    const dest = assertSafeTarget(path.join(rootDir, relPath));
    if (!overwriteRasters && isProtectedRasterPath(relPath) && fs.existsSync(dest)) {
      written.push({ path: relPath, bytes: fs.statSync(dest).size, preserved: true });
      continue;
    }
    writeFileAtomic(dest, buf);
    written.push({ path: relPath, bytes: buf.length });
  }
  return written;
}

if (require.main === module) {
  const args = new Set(process.argv.slice(2));
  if (args.has('--help') || args.has('-h')) {
    console.log('Usage: node scripts/build-assets.js [--svg-only] [--overwrite-rasters]');
    console.log('  --svg-only           Regenerate only assets/*.svg (never touches PNG/ICO)');
    console.log('  --overwrite-rasters  Allow overwriting existing custom portrait/icon PNGs');
    process.exit(0);
  }
  const svgOnly = args.has('--svg-only');
  const overwriteRasters = args.has('--overwrite-rasters');
  const results = svgOnly
    ? buildSvgAssets(ROOT)
    : buildAllAssets(ROOT, { overwriteRasters });
  const preserved = results.filter((r) => r.preserved);
  const updated = results.filter((r) => !r.preserved);
  console.log(
    `Generated ${updated.length} HeadHoncho Dual Adaptive visual assets` +
      (preserved.length
        ? ` (preserved ${preserved.length} custom raster PNGs; pass --overwrite-rasters to replace)`
        : '') +
      ':'
  );
  for (const r of results) {
    const tag = r.preserved ? ' [preserved]' : '';
    console.log(`  - ${r.path.padEnd(36)} ${String(r.bytes).padStart(7)} bytes${tag}`);
  }
}

module.exports = {
  PALETTES,
  FONT_SERIF,
  FONT_SANS,
  FONT_MONO,
  escapeXmlText,
  escapeXmlAttr,
  assertSafeXmlComment,
  escapeXmlComment,
  formatXmlComment,
  buildLogoSvg,
  buildBadgeSvg,
  buildSealSvg,
  buildAlterEgoEmblemSvg,
  renderSealPng,
  rosettePoints,
  star4Points,
  decodePng,
  isProtectedRasterPath,
  encodePng,
  encodeIco,
  buildSvgAssets,
  buildAllAssets,
};

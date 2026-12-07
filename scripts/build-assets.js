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

function renderSealPng(palette, emblemRgba128) {
  const size = 240;
  const rgba = new Uint8Array(size * size * 4);
  const cx = size / 2;
  const cy = size / 2;
  const outerR = 114;
  const midR = 102;
  const innerR = 92;

  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      const dx = px + 0.5 - cx;
      const dy = py + 0.5 - cy;
      const dist = Math.sqrt(dx * dx + dy * dy);
      const alpha = Math.max(0, Math.min(1, outerR + 0.5 - dist));
      if (alpha <= 0) continue;

      const t = Math.max(0, Math.min(1, ((px + py) / (size * 2))));
      let r = palette.rgbBg0[0] * (1 - t) + palette.rgbBg1[0] * t;
      let g = palette.rgbBg0[1] * (1 - t) + palette.rgbBg1[1] * t;
      let b = palette.rgbBg0[2] * (1 - t) + palette.rgbBg1[2] * t;

      if (dist >= outerR - 3.2) {
        r = palette.rgbAccent[0];
        g = palette.rgbAccent[1];
        b = palette.rgbAccent[2];
      } else if (Math.abs(dist - midR) < 1.2) {
        const angle = Math.atan2(dy, dx);
        if (Math.sin(angle * 36) > 0) {
          r = palette.rgbGold[0];
          g = palette.rgbGold[1];
          b = palette.rgbGold[2];
        }
      } else if (Math.abs(dist - innerR) < 0.8) {
        r = palette.rgbBorder[0];
        g = palette.rgbBorder[1];
        b = palette.rgbBorder[2];
      }

      const off = (py * size + px) * 4;
      rgba[off] = clampByte(r);
      rgba[off + 1] = clampByte(g);
      rgba[off + 2] = clampByte(b);
      rgba[off + 3] = clampByte(alpha * 255);
    }
  }

  blitRgba(rgba, size, size, emblemRgba128, 128, 56, 44);
  fillRectRgba(rgba, size, size, 48, 178, 144, 18, palette.rgbCapBg, 0.96);
  fillRectRgba(rgba, size, size, 72, 184, 96, 6, palette.rgbCapFg, 0.92);
  return encodePng(size, size, rgba);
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

function buildSealSvg(palette, cPathD, crestPathD, starPathD, personaTagOverride) {
  const personaTag = personaTagOverride || palette.displayName;
  const gradId = `hh-seal-${palette.id}`;
  const safeGradId = escapeXmlAttr(gradId);
  const safeAriaLabel = escapeXmlAttr(`HeadHoncho Executive Seal — ${personaTag}`);
  const safeTitle = escapeXmlText(`HeadHoncho Governance Seal (${personaTag} · ${palette.theme})`);
  const safePersonaTag = escapeXmlText(personaTag);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240" width="240" height="240" role="img" aria-label="${safeAriaLabel}">
  <title>${safeTitle}</title>
  <defs>
    <linearGradient id="${safeGradId}" x1="12%" y1="8%" x2="88%" y2="92%">
      <stop offset="0%" stop-color="${escapeXmlAttr(palette.bg0)}" />
      <stop offset="100%" stop-color="${escapeXmlAttr(palette.bg1)}" />
    </linearGradient>
  </defs>
  <circle cx="120" cy="120" r="114" fill="url(#${safeGradId})" stroke="${escapeXmlAttr(palette.accent)}" stroke-width="3" />
  <circle cx="120" cy="120" r="102" fill="none" stroke="${escapeXmlAttr(palette.gold)}" stroke-width="1.5" stroke-dasharray="4 3" />
  <circle cx="120" cy="120" r="92" fill="none" stroke="${escapeXmlAttr(palette.border)}" stroke-width="1.2" />
  <text x="120" y="50" text-anchor="middle" fill="${escapeXmlAttr(palette.inkMuted)}" font-family="${FONT_SANS}" font-size="9.5" font-weight="700" letter-spacing="2.2">CREW✦ MANDATE</text>
  <g transform="translate(64, 56) scale(0.109)">
    <path d="${escapeXmlAttr(crestPathD)}" fill="${escapeXmlAttr(palette.accent)}" opacity="0.92" />
    <path d="${escapeXmlAttr(cPathD)}" fill="${escapeXmlAttr(palette.ink)}" />
    <path d="${escapeXmlAttr(starPathD)}" fill="${escapeXmlAttr(palette.gold)}" />
  </g>
  <rect x="34" y="162" width="172" height="24" rx="12" fill="${escapeXmlAttr(palette.capBg)}" />
  <text x="120" y="178" text-anchor="middle" fill="${escapeXmlAttr(palette.capFg)}" font-family="${FONT_SANS}" font-size="9.5" font-weight="700" letter-spacing="1.4">${safePersonaTag}</text>
  <text x="120" y="203" text-anchor="middle" fill="${escapeXmlAttr(palette.inkMuted)}" font-family="${FONT_SANS}" font-size="8.0" font-weight="700" letter-spacing="1.0">ACTING CEO ↔ CHIEF OF STAFF</text>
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

    // Seals (Default -> Mandate Mike, plus Mike & Michele variants — Light & Dark)
    ['assets/seal.svg', Buffer.from(buildSealSvg(PALETTES.mikeLight, cPathD, mikeCrestPathD, starPathD, 'MANDATE MIKE'), 'utf8')],
    ['assets/seal-dark.svg', Buffer.from(buildSealSvg(PALETTES.mikeDark, cPathD, mikeCrestPathD, starPathD, 'MANDATE MIKE'), 'utf8')],
    ['assets/seal-mike.svg', Buffer.from(buildSealSvg(PALETTES.mikeLight, cPathD, mikeCrestPathD, starPathD, 'MANDATE MIKE'), 'utf8')],
    ['assets/seal-mike-dark.svg', Buffer.from(buildSealSvg(PALETTES.mikeDark, cPathD, mikeCrestPathD, starPathD, 'MANDATE MIKE'), 'utf8')],
    ['assets/seal-michele.svg', Buffer.from(buildSealSvg(PALETTES.micheleLight, cPathD, micheleCrestPathD, starPathD, 'MANDATE MICHELE'), 'utf8')],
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

  // Composite emblem sizes for logos, badges, and seals
  const mikeLight96 = downsampleRgba(mikeLight512, 512, 96);
  const mikeDark96 = downsampleRgba(mikeDark512, 512, 96);
  const mikeLight28 = downsampleRgba(mikeLight512, 512, 28);
  const mikeDark28 = downsampleRgba(mikeDark512, 512, 28);
  const micheleLight28 = downsampleRgba(micheleLight512, 512, 28);
  const micheleDark28 = downsampleRgba(micheleDark512, 512, 28);
  const mikeLight128 = rgba128;
  const mikeDark128 = downsampleRgba(mikeDark512, 512, 128);
  const micheleLight128 = downsampleRgba(micheleLight512, 512, 128);
  const micheleDark128 = downsampleRgba(micheleDark512, 512, 128);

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

  const sealLightPng = renderSealPng(PALETTES.mikeLight, mikeLight128);
  const sealDarkPng = renderSealPng(PALETTES.mikeDark, mikeDark128);
  const sealMikeLightPng = renderSealPng(PALETTES.mikeLight, mikeLight128);
  const sealMikeDarkPng = renderSealPng(PALETTES.mikeDark, mikeDark128);
  const sealMicheleLightPng = renderSealPng(PALETTES.micheleLight, micheleLight128);
  const sealMicheleDarkPng = renderSealPng(PALETTES.micheleDark, micheleDark128);

  const outputs = [
    ...buildSvgOutputEntries(geom),

    // Composite PNGs (Logos, Badges, Seals)
    ['assets/logo.png', logoLightPng],
    ['assets/logo-dark.png', logoDarkPng],
    ['assets/badge.png', badgeLightPng],
    ['assets/badge-dark.png', badgeDarkPng],
    ['assets/badge-mike.png', badgeMikeLightPng],
    ['assets/badge-mike-dark.png', badgeMikeDarkPng],
    ['assets/badge-michele.png', badgeMicheleLightPng],
    ['assets/badge-michele-dark.png', badgeMicheleDarkPng],
    ['assets/seal.png', sealLightPng],
    ['assets/seal-dark.png', sealDarkPng],
    ['assets/seal-mike.png', sealMikeLightPng],
    ['assets/seal-mike-dark.png', sealMikeDarkPng],
    ['assets/seal-michele.png', sealMicheleLightPng],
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
  isProtectedRasterPath,
  encodePng,
  encodeIco,
  buildSvgAssets,
  buildAllAssets,
};

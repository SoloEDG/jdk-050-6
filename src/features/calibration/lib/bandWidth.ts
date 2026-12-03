import type { FrameProfile, RowBand, WidthFitResult } from '../model/types';

/** erf 近似（Abramowitz & Stegun 7.1.26） */
function erf(x: number): number {
  const sign = x < 0 ? -1 : 1;
  const ax = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * ax);
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t
    + 0.254829592) * t * Math.exp(-ax * ax);
  return sign * y;
}

function normCdf(x: number): number {
  return 0.5 * (1 + erf(x / Math.SQRT2));
}

/**
 * 亮带剖面模型：宽度 wRows 的矩形曝光窗与 σ=psfRows 的高斯光学模糊卷积，
 * 再叠加幅度 A 与背景 bg。r 为顶起行坐标（与方向无关，宽度对方向对称）。
 */
export function bandShape(r: number, center: number, wRows: number, psfRows: number): number {
  if (psfRows <= 1e-6) {
    return Math.abs(r - center) <= wRows / 2 ? 1 : 0;
  }
  return normCdf((r - center + wRows / 2) / psfRows) - normCdf((r - center - wRows / 2) / psfRows);
}

export interface ExtractedBand {
  frame: number;
  row: number;
  widthRows: number;
  peak: number;
  snr: number;
  profile: number[];
  rowStart: number;
}

/** 从单帧行剖面中检测亮带（阈值 + 加权质心 + 二阶矩宽度） */
export function extractFrameBands(profile: number[], frame: number, options: {
  sigmaK?: number; minPeak?: number; mergeGap?: number;
} = {}): ExtractedBand[] {
  const mergeGap = options.mergeGap ?? 2;
  const n = profile.length;
  const sorted = [...profile].sort((a, b) => a - b);
  const median = sorted[Math.floor(n / 2)] ?? 0;
  const diffs: number[] = [];
  for (let i = 1; i < n; i++) diffs.push(Math.abs(profile[i] - profile[i - 1]));
  diffs.sort((a, b) => a - b);
  const mad = diffs[Math.floor(diffs.length / 2)] ?? 0;
  const noise = Math.max(mad * 1.4826, 1e-4);
  const threshold = median + Math.max(6 * noise, (options.minPeak ?? 0.12));
  const segments: [number, number][] = [];
  let start = -1;
  for (let i = 0; i < n; i++) {
    if (profile[i] > threshold) {
      if (start < 0) start = i;
    } else if (start >= 0) {
      segments.push([start, i - 1]);
      start = -1;
    }
  }
  if (start >= 0) segments.push([start, n - 1]);
  // 合并邻近段
  const merged: [number, number][] = [];
  for (const seg of segments) {
    const last = merged[merged.length - 1];
    if (last && seg[0] - last[1] <= mergeGap) last[1] = seg[1];
    else merged.push([...seg] as [number, number]);
  }
  return merged.map(([a, b]) => {
    let wSum = 0, cSum = 0, peak = 0;
    for (let r = a; r <= b; r++) {
      const w = Math.max(0, profile[r] - median);
      wSum += w;
      cSum += w * r;
      peak = Math.max(peak, profile[r]);
    }
    const row = wSum > 0 ? cSum / wSum : (a + b) / 2;
    let varSum = 0;
    for (let r = a; r <= b; r++) {
      const w = Math.max(0, profile[r] - median);
      varSum += w * (r - row) ** 2;
    }
    const sigma = wSum > 0 ? Math.sqrt(varSum / wSum) : (b - a) / 2;
    const half = Math.max(4, Math.ceil(2.6 * sigma) + 2);
    const rs = Math.max(0, Math.round(row) - half);
    const re = Math.min(n - 1, Math.round(row) + half);
    return {
      frame, row, widthRows: 2.355 * sigma, peak,
      snr: (peak - median) / noise,
      profile: profile.slice(rs, re + 1), rowStart: rs,
    };
  }).filter(b => b.peak - median > 0.05);
}

/** 在原始帧剖面中定位指定行附近的亮带剖面（供宽度拟合） */
function profileForBand(frames: FrameProfile[] | undefined, band: RowBand): { values: number[]; rowStart: number; centerLocal: number } | null {
  if (band.profile && band.rowStart !== undefined) {
    return { values: band.profile, rowStart: band.rowStart, centerLocal: band.row - band.rowStart };
  }
  const frame = frames?.find(f => f.frame === band.frame);
  if (!frame) return null;
  const half = 8;
  const rs = Math.max(0, Math.round(band.row) - half);
  const re = Math.min(frame.rows.length - 1, Math.round(band.row) + half);
  return { values: frame.rows.slice(rs, re + 1), rowStart: rs, centerLocal: band.row - rs };
}

interface BandShapeData { values: number[]; center: number }

function solveLinear(x1: number[], x2: number[], y: number[]): [number, number] {
  // y ≈ A*x1 + bg*x2 ；最小二乘 2x2 正规方程
  let s11 = 0, s12 = 0, s22 = 0, t1 = 0, t2 = 0;
  for (let i = 0; i < y.length; i++) {
    s11 += x1[i] * x1[i]; s12 += x1[i] * x2[i]; s22 += x2[i] * x2[i];
    t1 += x1[i] * y[i]; t2 += x2[i] * y[i];
  }
  const det = s11 * s22 - s12 * s12;
  if (Math.abs(det) < 1e-12) return [0, 0];
  return [(t1 * s22 - t2 * s12) / det, (s11 * t2 - s12 * t1) / det];
}

/**
 * 联合拟合所有亮带剖面的曝光宽度 wRows 与光学 σ_psf（共享参数）。
 * 每条剖面的中心、幅度、背景单独估计；对 (w, psf) 做网格+坐标细化搜索。
 */
export function fitExposureWidth(
  frames: FrameProfile[] | undefined,
  bands: RowBand[],
  knownPsfRows?: number,
): WidthFitResult | null {
  const data: BandShapeData[] = [];
  for (const band of bands) {
    const p = profileForBand(frames, band);
    if (!p || p.values.length < 5) continue;
    // 用加权质心微调中心
    const bg = [...p.values].sort((a, b) => a - b)[Math.floor(p.values.length / 2)];
    let wSum = 0, cSum = 0;
    p.values.forEach((v, i) => {
      const w = Math.max(0, v - bg);
      wSum += w; cSum += w * (p.rowStart + i);
    });
    const centerAbs = wSum > 0 ? cSum / wSum : p.rowStart + p.centerLocal;
    data.push({ values: p.values, center: centerAbs - p.rowStart });
  }
  if (data.length === 0) return null;

  const evaluate = (wRows: number, psf: number): number => {
    let sse = 0;
    for (const d of data) {
      const shape = d.values.map((_, i) => bandShape(i, d.center, wRows, psf));
      const ones = d.values.map(() => 1);
      const [amp, bg] = solveLinear(shape, ones, d.values);
      for (let i = 0; i < d.values.length; i++) {
        const pred = amp * shape[i] + bg;
        sse += (pred - d.values[i]) ** 2;
      }
    }
    return sse;
  };

  let best = { w: 0.8, psf: 0.6, sse: Number.POSITIVE_INFINITY };
  const psfGrid = knownPsfRows !== undefined ? [knownPsfRows] : Array.from({ length: 47 }, (_, i) => 0.2 + i * 0.05);
  const wGrid = Array.from({ length: 41 }, (_, i) => 0.1 + i * 0.1);
  for (const psf of psfGrid) {
    for (const w of wGrid) {
      const sse = evaluate(w, psf);
      if (sse < best.sse) best = { w, psf, sse };
    }
  }
  // 坐标细化
  let stepW = 0.05, stepP = knownPsfRows !== undefined ? 0 : 0.025;
  for (let iter = 0; iter < 5; iter++) {
    let improved = false;
    for (const dw of [-stepW, 0, stepW]) {
      for (const dp of [-stepP, 0, stepP]) {
        const w = Math.max(0.02, best.w + dw);
        const psf = Math.max(0.05, best.psf + dp);
        const sse = evaluate(w, psf);
        if (sse < best.sse) { best = { w, psf, sse }; improved = true; }
      }
    }
    stepW *= 0.5; stepP *= 0.5;
    if (!improved) break;
  }
  return {
    widthRows: best.w,
    psfSigmaRows: best.psf,
    widthSec: 0, // 由调用方按选定 τ 换算
    method: knownPsfRows !== undefined
      ? `已知 PSF σ=${knownPsfRows.toFixed(2)} 行下的矩形曝光窗去卷积`
      : '亮带剖面（矩形曝光×高斯模糊）联合最小二乘',
    sse: best.sse,
    bandCount: data.length,
  };
}

/** 仅有带宽量时的宽度估计：方差解耦（需已知 PSF）或直接等效宽 */
export function widthFromMeasured(
  bands: RowBand[],
  tau: number,
  psfRows?: number,
): { widthRows: number; widthSec: number; method: string } {
  const widths = bands.map(b => b.widthRows).filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0);
  const fwhmToSigma = (fwhm: number) => fwhm / 2.355;
  if (psfRows !== undefined && widths.length) {
    const wRows = widths.reduce((s, w) => {
      const sigmaObs = fwhmToSigma(w);
      return s + Math.sqrt(Math.max(0, 12 * (sigmaObs ** 2 - psfRows ** 2)));
    }, 0) / widths.length;
    return { widthRows: wRows, widthSec: wRows * tau, method: `由 FWHM 与已知 PSF σ=${psfRows} 行做方差解耦` };
  }
  const wRows = widths.length ? widths.reduce((a, b) => a + b, 0) / widths.length : 1;
  return { widthRows: wRows, widthSec: wRows * tau, method: '无剖面/PSF 信息，以亮带等效宽度作为曝光宽度上界' };
}

import type {
  CalibrationDataset, CandidateScale, FrameDivergence, ScanDirection,
} from '../model/types';

export const MODEL_ID = 'rolling-shutter-line-scan/v1';
export const MODEL_CONVENTION =
  '滚动快门逐行读出：t = intercept + slope·K，K = frame·rows + j，j 为沿扫描方向的行步序；' +
  '亮带中心对应行曝光中心时刻，intercept 打包帧触发锚点、触发延迟与曝光半宽。';

export const DIRECTION_LABEL: Record<ScanDirection, string> = {
  1: '顶→底（顶行先扫）',
  [-1]: '底→顶（底行先扫）',
} as Record<ScanDirection, string>;

export function scanStep(row: number, direction: ScanDirection, rows: number): number {
  return direction === 1 ? row : rows - 1 - row;
}

/** 跨帧连续扫描坐标 K（行单位，可为小数） */
export function scanK(frame: number, row: number, direction: ScanDirection, rows: number): number {
  return frame * rows + scanStep(row, direction, rows);
}

/** K 反解为 (帧, 顶起行号) */
export function rowFromK(k: number, direction: ScanDirection, rows: number): { frame: number; row: number } {
  const frame = Math.floor(k / rows);
  const step = k - frame * rows;
  return { frame, row: direction === 1 ? step : rows - 1 - step };
}

export function nominalFramePeriod(dataset: CalibrationDataset): number {
  return dataset.camera.nominalFramePeriod
    ?? (dataset.anchor ? dataset.camera.rows * 1e-4 : 0.012);
}

/** 候选刻度下，某帧某行亮带中心对应的绝对时刻（s） */
export function scaleTime(scale: CandidateScale, dataset: CalibrationDataset, frame: number, row: number): number {
  if (scale.kind === 'naive-frame') {
    const period = scale.framePeriod ?? nominalFramePeriod(dataset);
    return dataset.anchor.triggerTime + (frame - dataset.anchor.frame) * period;
  }
  return scale.intercept + scale.slope * scanK(frame, row, scale.direction, dataset.camera.rows);
}

/** 候选刻度下，已知绝对时刻反解亮带应在的 (帧, 行, K)；帧戳法无法给出行 */
export function scaleLocate(
  scale: CandidateScale, dataset: CalibrationDataset, time: number,
): { frame: number; row: number; k: number } | null {
  const rows = dataset.camera.rows;
  if (scale.kind === 'naive-frame') {
    const period = scale.framePeriod ?? nominalFramePeriod(dataset);
    const frame = dataset.anchor.frame + Math.round((time - dataset.anchor.triggerTime) / period);
    return { frame, row: Number.NaN, k: Number.NaN };
  }
  if (Math.abs(scale.slope) < 1e-12) return null;
  const k = (time - scale.intercept) / scale.slope;
  const located = rowFromK(k, scale.direction, rows);
  return { ...located, k };
}

/** 加权一元线性拟合 t = a + m·k，返回斜率/截距与 K 域残差 */
export function fitTimeVsK(points: { t: number; k: number; weight?: number }[]): {
  slope: number; intercept: number; rmsRows: number; rmsTimeUs: number;
} {
  const usable = points.filter(p => Number.isFinite(p.t) && Number.isFinite(p.k));
  const n = usable.length;
  if (n < 2) return { slope: 0, intercept: 0, rmsRows: Number.POSITIVE_INFINITY, rmsTimeUs: Number.POSITIVE_INFINITY };
  let wSum = 0, kt = 0, kk = 0, tt = 0, ktt = 0;
  for (const p of usable) {
    const w = p.weight ?? 1;
    wSum += w;
    kt += w * p.k;
    tt += w * p.t;
    kk += w * p.k * p.k;
    ktt += w * p.k * p.t;
  }
  const kMean = kt / wSum;
  const tMean = tt / wSum;
  const sxx = kk / wSum - kMean * kMean;
  if (Math.abs(sxx) < 1e-18) return { slope: 0, intercept: tMean, rmsRows: Number.POSITIVE_INFINITY, rmsTimeUs: Number.POSITIVE_INFINITY };
  const slope = (ktt / wSum - kMean * tMean) / sxx;
  const intercept = tMean - slope * kMean;
  let seK = 0, seT = 0;
  for (const p of usable) {
    const kPred = Math.abs(slope) > 1e-12 ? (p.t - intercept) / slope : p.k;
    const eK = kPred - p.k;
    const eT = intercept + slope * p.k - p.t;
    seK += eK * eK;
    seT += eT * eT;
  }
  return { slope, intercept, rmsRows: Math.sqrt(seK / n), rmsTimeUs: Math.sqrt(seT / n) * 1e6 };
}

/** 逐行比较两套刻度在某一帧上的绝对时间差，合并超阈行段 */
export function divergenceOnFrame(
  a: CandidateScale, b: CandidateScale, dataset: CalibrationDataset,
  frame: number, thresholdUs: number,
): FrameDivergence {
  const n = dataset.camera.rows;
  const flags: { r: number; deltaUs: number }[] = [];
  let maxDelta = 0;
  for (let r = 0; r < n; r++) {
    const deltaUs = (scaleTime(a, dataset, frame, r) - scaleTime(b, dataset, frame, r)) * 1e6;
    const abs = Math.abs(deltaUs);
    if (abs > maxDelta) maxDelta = abs;
    if (abs > thresholdUs) flags.push({ r, deltaUs });
  }
  const ranges: FrameDivergence['ranges'] = [];
  for (const flag of flags) {
    const last = ranges[ranges.length - 1];
    if (last && flag.r === last.r1 + 1) {
      last.r1 = flag.r;
      if (Math.abs(flag.deltaUs) > last.maxDeltaUs) last.maxDeltaUs = Math.abs(flag.deltaUs);
    } else {
      ranges.push({ r0: flag.r, r1: flag.r, maxDeltaUs: Math.abs(flag.deltaUs) });
    }
  }
  return { frame, ranges, totalRows: flags.length, maxDeltaUs: maxDelta, thresholdUs };
}

/** 自动分歧阈值：3 倍选定刻度时间残差，下限 20 µs */
export function autoThresholdUs(scale: CandidateScale | undefined): number {
  return Math.max(20, 3 * (scale?.rmsTimeUs ?? 0));
}

export function mergeRanges(ranges: { k0: number; k1: number }[]): { k0: number; k1: number }[] {
  const sorted = ranges.map(r => ({ k0: Math.min(r.k0, r.k1), k1: Math.max(r.k0, r.k1) }))
    .sort((a, b) => a.k0 - b.k0);
  const merged: { k0: number; k1: number }[] = [];
  for (const r of sorted) {
    const last = merged[merged.length - 1];
    if (last && r.k0 <= last.k1 + 0.5) last.k1 = Math.max(last.k1, r.k1);
    else merged.push({ ...r });
  }
  return merged;
}

/** 把 K 区间翻译为“帧 · 行段”的人类可读标签（按指定方向） */
export function describeKRange(k0: number, k1: number, direction: ScanDirection, rows: number): string {
  const a = rowFromK(k0, direction, rows);
  const b = rowFromK(k1, direction, rows);
  if (a.frame === b.frame) return `帧 ${a.frame} · 第 ${Math.min(a.row, b.row).toFixed(0)}–${Math.max(a.row, b.row).toFixed(0)} 行`;
  return `帧 ${a.frame} 第 ${a.row.toFixed(0)} 行 → 帧 ${b.frame} 第 ${b.row.toFixed(0)} 行（跨帧卷绕）`;
}

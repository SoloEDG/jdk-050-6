import { fitExposureWidth, widthFromMeasured } from './bandWidth';
import {
  autoThresholdUs, describeKRange, divergenceOnFrame, fitTimeVsK, mergeRanges,
  MODEL_CONVENTION, MODEL_ID, nominalFramePeriod, rowFromK, scaleLocate, scaleTime, scanK,
} from './scanModel';
import type {
  AnalysisSelection, BandError, CalibrationDataset, CalibrationReport, CandidateScale,
  CandidateValidation, CheckReport, CoverageRange, CoverageReport, FastTrackPoint,
  FastTrackRecord, HoldoutReport, ReconstructedPoint, ScanDirection, TrackReconstruction,
} from '../model/types';

const PLAUSIBLE_RMS_ROWS = 2.5;

function pulseKnownTime(group: CalibrationDataset['groups'][number], order: 1 | 2): number {
  return order === 1 ? group.firstEmission : group.firstEmission + group.interval;
}

function residualStats(points: { t: number; k: number }[], slope: number, intercept: number) {
  let seK = 0; let seT = 0;
  for (const p of points) {
    const kPred = Math.abs(slope) > 1e-12 ? (p.t - intercept) / slope : p.k;
    seK += (kPred - p.k) ** 2;
    seT += (intercept + slope * p.k - p.t) ** 2;
  }
  const n = Math.max(1, points.length);
  return { rmsRows: Math.sqrt(seK / n), rmsTimeUs: Math.sqrt(seT / n) * 1e6 };
}

function buildDirectionCandidate(
  ds: CalibrationDataset, selection: AnalysisSelection, dir: ScanDirection,
  widthRows: number | null, widthMethod: string | null,
): CandidateScale {
  const n = ds.camera.rows;
  const groups = selection.fitGroupIds
    .map(id => ds.groups.find(g => g.id === id))
    .filter((g): g is NonNullable<typeof g> => Boolean(g));
  const points: { t: number; k: number; weight: number }[] = [];
  for (const g of groups) {
    for (const pulse of g.pulses) {
      const t = pulseKnownTime(g, pulse.order);
      const k = scanK(pulse.band.frame, pulse.band.row, dir, n);
      const sigma = pulse.band.sigmaRow ?? 0.12;
      points.push({ t, k, weight: 1 / (sigma * sigma + 0.01) });
    }
  }
  const fit = fitTimeVsK(points);
  const orderConsistent = groups.every(g =>
    scanK(g.pulses[1].band.frame, g.pulses[1].band.row, dir, n)
    - scanK(g.pulses[0].band.frame, g.pulses[0].band.row, dir, n) > 0);
  const plausible = groups.length >= 2
    && fit.slope > 0
    && orderConsistent
    && Number.isFinite(fit.rmsRows)
    && fit.rmsRows <= PLAUSIBLE_RMS_ROWS;
  const tau = Math.abs(fit.slope);
  const notes: string[] = [];
  notes.push(`参与拟合 ${groups.length} 组 / ${points.length} 个脉冲`);
  notes.push(`K 域拟合残差 ${fit.rmsRows.toFixed(3)} 行（时间 ${fit.rmsTimeUs.toFixed(2)} µs）`);
  if (!orderConsistent) notes.push('脉冲先后次序与该方向的扫描步序不一致');
  if (fit.slope <= 0) notes.push('拟合斜率为负：时间随该扫描坐标倒退，方向假设不成立');
  if (fit.rmsRows > PLAUSIBLE_RMS_ROWS) notes.push(`残差超过可行性门限 ${PLAUSIBLE_RMS_ROWS} 行`);
  return {
    id: dir === 1 ? 'dir-up' : 'dir-down',
    label: dir === 1 ? '候选 A · 顶→底扫描刻度' : '候选 B · 底→顶扫描刻度',
    kind: 'direction-fit', direction: dir,
    slope: fit.slope, tau, intercept: fit.intercept,
    width: widthRows !== null ? widthRows * tau : null,
    widthRows, widthMethod: widthMethod ?? undefined,
    rmsRows: fit.rmsRows, rmsTimeUs: fit.rmsTimeUs,
    orderConsistent, plausible,
    fitGroupIds: groups.map(g => g.id), notes,
  };
}

function buildTriggerCandidate(ds: CalibrationDataset, base: CandidateScale, widthRows: number | null): CandidateScale {
  const n = ds.camera.rows;
  const widthSec = widthRows !== null ? widthRows * base.tau : 0;
  // 锚点帧触发沿对齐该帧首个扫描步（K = anchor.frame·N）的曝光起点
  const intercept = ds.anchor.triggerTime - ds.anchor.frame * n * base.slope + widthSec / 2;
  const fitGroups = ds.groups.filter(g => base.fitGroupIds.includes(g.id));
  const points = fitGroups.flatMap(g => g.pulses.map(pulse => ({
    t: pulseKnownTime(g, pulse.order),
    k: scanK(pulse.band.frame, pulse.band.row, base.direction, n),
  })));
  const stats = residualStats(points, base.slope, intercept);
  const offsetUs = (intercept - base.intercept) * 1e6;
  const notes = [
    `以帧 ${ds.anchor.frame} 触发锚点 ${ds.anchor.triggerTime.toFixed(6)} s 直接定标（假设触发→首行无延迟）`,
    `与脉冲绝对时刻拟合刻度的截距差 ${offsetUs >= 0 ? '+' : ''}${offsetUs.toFixed(1)} µs（即整帧触发偏移）`,
    `残差 ${stats.rmsRows.toFixed(3)} 行 / ${stats.rmsTimeUs.toFixed(2)} µs`,
  ];
  return {
    id: 'trigger-anchor', label: '候选 C · 帧触发锚点刻度', kind: 'trigger-anchor',
    direction: base.direction, slope: base.slope, tau: base.tau, intercept,
    width: base.width, widthRows: base.widthRows, widthMethod: base.widthMethod,
    rmsRows: stats.rmsRows, rmsTimeUs: stats.rmsTimeUs,
    orderConsistent: base.orderConsistent,
    plausible: base.plausible && Math.abs(offsetUs) <= Math.max(100, 10 * base.rmsTimeUs),
    fitGroupIds: base.fitGroupIds, notes,
  };
}

function buildNaiveCandidate(ds: CalibrationDataset, base: CandidateScale): CandidateScale {
  const period = ds.camera.nominalFramePeriod ?? ds.camera.rows * base.tau;
  const n = ds.camera.rows;
  const fitGroups = ds.groups.filter(g => base.fitGroupIds.includes(g.id));
  const seT = fitGroups.flatMap(g => g.pulses.map(pulse => {
    const tObs = scaleTime({ ...base, kind: 'naive-frame', framePeriod: period },
      ds, pulse.band.frame, pulse.band.row);
    return (tObs - pulseKnownTime(g, pulse.order)) ** 2;
  })).reduce((s, v) => s + v, 0) / Math.max(1, fitGroups.reduce((c, g) => c + g.pulses.length, 0));
  const rmsTimeUs = Math.sqrt(seT) * 1e6;
  return {
    id: 'naive-frame', label: '基线 · 逐帧触发戳（无行扫描校正）', kind: 'naive-frame',
    direction: base.direction, slope: period / n, tau: period / n,
    intercept: ds.anchor.triggerTime - ds.anchor.frame * period,
    width: base.width, widthRows: base.widthRows, widthMethod: base.widthMethod,
    rmsRows: rmsTimeUs / 1e6 / Math.max(base.tau, 1e-9), rmsTimeUs,
    orderConsistent: false, plausible: false, framePeriod: period, fitGroupIds: base.fitGroupIds,
    notes: [
      `帧戳周期 ${(period * 1e3).toFixed(2)} ms（相机标称），帧内所有行共用同一时刻`,
      `拟合脉冲时刻 RMS 误差 ${rmsTimeUs.toFixed(1)} µs（帧内扫描读出被整帧偏移吸收）`,
      '不能反解帧内亮带行号；仅作为标定前基线',
    ],
  };
}

type ValidationItem = { id: string; time: number; band: CalibrationDataset['groups'][number]['pulses'][number]['band'] };

function validateLocalization(
  scale: CandidateScale, ds: CalibrationDataset, items: ValidationItem[], role: 'holdout' | 'check',
): CandidateValidation {
  const n = ds.camera.rows;
  const errors: BandError[] = [];
  let kSq = 0; let tSq = 0; let kCount = 0; let maxK = 0; let maxT = 0; let frameMismatches = 0;
  for (const item of items) {
    const located = scaleLocate(scale, ds, item.time);
    const kObs = scanK(item.band.frame, item.band.row, scale.direction, n);
    const tCorrected = scaleTime(scale, ds, item.band.frame, item.band.row);
    const timeErrorUs = (tCorrected - item.time) * 1e6;
    let kErrorRows: number | null = null;
    let sameFrameRowError: number | null = null;
    let predictedFrame: number | null = null;
    let predictedRow: number | null = null;
    if (located && Number.isFinite(located.k)) {
      predictedFrame = located.frame;
      predictedRow = Number.isFinite(located.row) ? located.row : null;
      kErrorRows = located.k - kObs;
      kSq += kErrorRows ** 2; kCount++; maxK = Math.max(maxK, Math.abs(kErrorRows));
      if (predictedFrame !== item.band.frame) frameMismatches++;
      if (predictedRow !== null && predictedFrame === item.band.frame) {
        sameFrameRowError = predictedRow - item.band.row;
      }
    }
    tSq += timeErrorUs ** 2; maxT = Math.max(maxT, Math.abs(timeErrorUs));
    errors.push({
      pulseId: item.id, role, knownTime: item.time,
      observedFrame: item.band.frame, observedRow: item.band.row,
      predictedFrame, predictedRow, kErrorRows, sameFrameRowError, timeErrorUs,
    });
  }
  return {
    scaleId: scale.id, errors,
    rmsKRows: kCount ? Math.sqrt(kSq / kCount) : Number.POSITIVE_INFINITY,
    maxAbsKRows: maxK, frameMismatches,
    rmsTimeUs: items.length ? Math.sqrt(tSq / items.length) : 0, maxAbsTimeUs: maxT,
  };
}

function checkItemsFromDataset(ds: CalibrationDataset, fitIds: string[], holdoutId: string | null) {
  const items: ValidationItem[] = [];
  const pulseIds: string[] = [];
  for (const g of ds.groups) {
    if (fitIds.includes(g.id) || g.id === holdoutId) continue;
    for (const pulse of g.pulses) {
      items.push({ id: pulse.id, time: pulseKnownTime(g, pulse.order), band: pulse.band });
      pulseIds.push(pulse.id);
    }
  }
  for (const c of ds.checks ?? []) {
    items.push({ id: c.id, time: c.emission, band: c.band });
    pulseIds.push(c.id);
  }
  return { items, pulseIds };
}

function framesBetweenK(k0: number, k1: number, n: number): number[] {
  const a = rowFromK(Math.min(k0, k1), 1, n).frame;
  const b = rowFromK(Math.max(k0, k1), 1, n).frame;
  return Array.from({ length: b - a + 1 }, (_, i) => a + i);
}

function buildCoverage(
  ds: CalibrationDataset, rec: CandidateScale, alternatives: CandidateScale[], thresholdUs: number,
): CoverageReport {
  const n = ds.camera.rows;
  const allBands: { frame: number; row: number; sigma?: number; width?: number; source: string }[] = [];
  for (const g of ds.groups) for (const p of g.pulses) {
    allBands.push({ frame: p.band.frame, row: p.band.row, sigma: p.band.sigmaRow, width: p.band.widthRows, source: g.id });
  }
  for (const c of ds.checks ?? []) {
    allBands.push({ frame: c.band.frame, row: c.band.row, sigma: c.band.sigmaRow, width: c.band.widthRows, source: c.id });
  }
  const frameSet = new Set<number>([ds.anchor.frame, ...(ds.frames ?? []).map(f => f.frame), ...allBands.map(b => b.frame)]);
  const fmin = Math.min(...frameSet);
  const fmax = Math.max(...frameSet);
  const domainK0 = fmin * n;
  const domainK1 = (fmax + 1) * n - 1;

  const constrained = mergeRanges(allBands.map(b => {
    const k = scanK(b.frame, b.row, rec.direction, n);
    const half = Math.max(1.5, 3 * (b.sigma ?? 0.12) + 0.5 * (b.width ?? 1.5));
    return { k0: k - half, k1: k + half };
  })).map(r => ({ ...r, sources: [] as string[] }));
  for (const r of constrained) {
    r.sources = allBands.filter(b => {
      const k = scanK(b.frame, b.row, rec.direction, n);
      return k >= r.k0 - 1 && k <= r.k1 + 1;
    }).map(b => b.source);
  }
  const cMin = constrained.length ? constrained[0].k0 : domainK0;
  const cMax = constrained.length ? constrained[constrained.length - 1].k1 : domainK1;

  const gaps: CoverageRange[] = [];
  let cursor = cMin;
  for (const r of constrained) {
    if (r.k0 > cursor + 0.5) {
      gaps.push({
        k0: cursor, k1: r.k0, kind: 'gap',
        label: `脉冲约束空档：${describeKRange(cursor, r.k0, rec.direction, n)}（线性模型内插，无直接亮带约束）`,
        frames: framesBetweenK(cursor, r.k0, n),
      });
    }
    cursor = Math.max(cursor, r.k1);
  }

  const extrapolation: CoverageRange[] = [];
  if (cMin > domainK0 + 0.5) extrapolation.push({
    k0: domainK0, k1: cMin, kind: 'extrapolation',
    label: `外推区间：${describeKRange(domainK0, cMin, rec.direction, n)}（早于所有脉冲约束，绝对时刻靠模型外推）`,
    frames: framesBetweenK(domainK0, cMin, n),
  });
  if (cMax < domainK1 - 0.5) extrapolation.push({
    k0: cMax, k1: domainK1, kind: 'extrapolation',
    label: `外推区间：${describeKRange(cMax, domainK1, rec.direction, n)}（晚于所有脉冲约束，绝对时刻靠模型外推）`,
    frames: framesBetweenK(cMax, domainK1, n),
  });

  const alt = alternatives.find(s => s.id !== rec.id && s.kind === 'direction-fit' && s.plausible)
    ?? alternatives.find(s => s.id !== rec.id && s.kind === 'direction-fit')
    ?? alternatives.find(s => s.id !== rec.id);

  const divergenceByFrame = alt
    ? Array.from({ length: fmax - fmin + 1 }, (_, i) => fmin + i)
      .map(f => divergenceOnFrame(rec, alt, ds, f, thresholdUs))
    : [];

  const ambiguous: CoverageRange[] = [];
  if (alt) {
    for (const d of divergenceByFrame) {
      for (const r of d.ranges) {
        const k0 = scanK(d.frame, r.r0, rec.direction, n);
        const k1 = scanK(d.frame, r.r1, rec.direction, n);
        ambiguous.push({
          k0: Math.min(k0, k1), k1: Math.max(k0, k1), kind: 'ambiguous',
          label: `帧 ${d.frame} 第 ${r.r0}–${r.r1} 行：「${rec.label}」与「${alt.label}」绝对时刻差峰值 ${r.maxDeltaUs.toFixed(0)} µs > ${thresholdUs.toFixed(0)} µs`,
          frames: [d.frame],
        });
      }
    }
  }

  const uncalibratable = [...extrapolation, ...ambiguous].sort((a, b) => a.k0 - b.k0);
  return {
    domainK0, domainK1, domainFrames: [fmin, fmax], toleranceUs: thresholdUs,
    constrained, gaps, extrapolation, ambiguous, divergenceByFrame, uncalibratable,
  };
}

function reconstructWithPitch(
  track: FastTrackRecord,
  timeFor: (p: FastTrackPoint) => number,
  method: TrackReconstruction['method'], scaleId: string | undefined,
  pitchMm: number,
): TrackReconstruction {
  const points: ReconstructedPoint[] = track.points.map(p => ({
    id: p.id, xMm: p.xMm, yMm: p.yMm ?? p.row * pitchMm,
    frame: p.frame, row: p.row, time: timeFor(p), timeRef: p.trueTime,
  }));
  let length = 0;
  for (let i = 1; i < points.length; i++) {
    length += Math.hypot(points[i].xMm - points[i - 1].xMm, points[i].yMm - points[i - 1].yMm);
  }
  const tFirst = points[0]?.time ?? 0;
  const tLast = points[points.length - 1]?.time ?? 0;
  const realSpan = Math.abs(tLast - tFirst);
  const nP = points.length;
  const meanT = points.reduce((s, p) => s + p.time, 0) / nP;
  let stt = 0;
  for (const p of points) stt += (p.time - meanT) ** 2;
  let vx = 0; let vy = 0;
  if (stt > 1e-18) {
    const meanX = points.reduce((s, p) => s + p.xMm, 0) / nP;
    const meanY = points.reduce((s, p) => s + p.yMm, 0) / nP;
    for (const p of points) {
      vx += (p.time - meanT) * (p.xMm - meanX);
      vy += (p.time - meanT) * (p.yMm - meanY);
    }
    vx /= stt; vy /= stt;
  }
  let rmsErr: number | null = null;
  let maxErr: number | null = null;
  const refs = points.filter(p => p.timeRef !== undefined);
  if (refs.length) {
    let sq = 0; let mx = 0;
    for (const p of refs) {
      const e = (p.time - (p.timeRef as number)) * 1e6;
      sq += e * e; mx = Math.max(mx, Math.abs(e));
    }
    rmsErr = Math.sqrt(sq / refs.length);
    maxErr = mx;
  }
  return {
    trackId: track.id, label: track.label, method, scaleId, points,
    speedMmS: realSpan > 1e-7 ? length / realSpan : Number.NaN,
    regressionSpeedMmS: Math.hypot(vx, vy),
    timeSpanMs: realSpan * 1e3, rmsTimeErrorUs: rmsErr, maxTimeErrorUs: maxErr,
    referenceSpeedMmS: track.referenceSpeedMmS ?? null,
  };
}

export function analyzeCalibration(
  ds: CalibrationDataset, selection: AnalysisSelection, preferredSelectedId?: string,
): CalibrationReport {
  // 1) 曝光宽度（剖面联合拟合；无剖面则带宽解耦/等效宽）
  const fitBands = selection.fitGroupIds
    .map(id => ds.groups.find(g => g.id === id))
    .filter((g): g is NonNullable<typeof g> => Boolean(g))
    .flatMap(g => g.pulses.map(p => p.band));

  const widthFit = fitExposureWidth(ds.frames, fitBands, undefined);
  let widthRows: number | null = null;
  let widthMethod: string | null = null;
  let width: CalibrationReport['width'] = null;
  if (widthFit) {
    widthRows = widthFit.widthRows;
    widthMethod = widthFit.method;
    width = { ...widthFit, widthSec: 0 };
  } else {
    const wm = widthFromMeasured(fitBands, ds.camera.rows * 1e-4, ds.camera.psfSigmaRows);
    widthRows = wm.widthRows; widthMethod = wm.method;
    width = {
      widthRows: wm.widthRows, psfSigmaRows: ds.camera.psfSigmaRows ?? Number.NaN,
      widthSec: wm.widthSec, method: wm.method, sse: 0, bandCount: fitBands.length,
    };
  }

  // 2) 两套方向候选
  const up = buildDirectionCandidate(ds, selection, 1, widthRows, widthMethod);
  const down = buildDirectionCandidate(ds, selection, -1, widthRows, widthMethod);
  const dirCandidates = [up, down];

  // 3) 先用方向候选评估预留组，确定主方向（触发/帧戳刻度依附主方向）
  const holdoutGroup = selection.holdoutGroupId
    ? ds.groups.find(g => g.id === selection.holdoutGroupId) : undefined;
  const holdoutItems: ValidationItem[] | null = holdoutGroup
    ? holdoutGroup.pulses.map(p => ({ id: p.id, time: pulseKnownTime(holdoutGroup, p.order), band: p.band }))
    : null;
  let provisionalWinnerId: string | null = null;
  if (holdoutItems) {
    const evals = dirCandidates
      .map(c => [c, validateLocalization(c, ds, holdoutItems, 'holdout')] as const)
      .filter(([, v]) => Number.isFinite(v.rmsKRows))
      .sort((a, b) => a[1].rmsKRows - b[1].rmsKRows);
    provisionalWinnerId = evals[0]?.[0].id ?? null;
  }
  const bestFitDir = [...dirCandidates].filter(c => c.plausible).sort((a, b) => a.rmsRows - b.rmsRows)[0]
    ?? [...dirCandidates].sort((a, b) => a.rmsRows - b.rmsRows)[0];
  const primaryDir = dirCandidates.find(c => c.id === provisionalWinnerId) ?? bestFitDir;

  // 4) 触发锚点刻度与帧戳基线
  const trigger = buildTriggerCandidate(ds, primaryDir, widthRows);
  const naive = buildNaiveCandidate(ds, primaryDir);
  const candidates = [up, down, trigger, naive];
  for (const c of candidates) {
    if (widthRows !== null) c.width = widthRows * c.tau;
  }

  // 5) 预留组完整报告（含全部候选）
  let holdout: HoldoutReport | null = null;
  if (holdoutGroup && holdoutItems) {
    const byScale: Record<string, CandidateValidation> = {};
    for (const c of candidates) byScale[c.id] = validateLocalization(c, ds, holdoutItems, 'holdout');
    const winner = [...candidates]
      .filter(c => Number.isFinite(byScale[c.id].rmsKRows))
      .sort((a, b) => byScale[a.id].rmsKRows - byScale[b.id].rmsKRows)[0];
    holdout = { groupId: holdoutGroup.id, byScale, winnerId: winner?.id ?? primaryDir.id };
  }

  // 6) 独立脉冲时刻检验
  const { items: checkItems, pulseIds } = checkItemsFromDataset(ds, selection.fitGroupIds, selection.holdoutGroupId);
  const checkByScale: Record<string, CandidateValidation> = {};
  for (const c of candidates) checkByScale[c.id] = validateLocalization(c, ds, checkItems, 'check');
  const checkWinner = [...candidates].sort((a, b) => checkByScale[a.id].rmsTimeUs - checkByScale[b.id].rmsTimeUs)[0];
  const checks: CheckReport = { pulseIds, byScale: checkByScale, winnerId: checkWinner?.id ?? primaryDir.id };

  // 7) 推荐刻度：预留定位优先，其次独立检验，再取主方向
  const recommendedId = holdout?.winnerId ?? checks.winnerId ?? primaryDir.id;
  const rec = candidates.find(c => c.id === recommendedId) ?? primaryDir;
  if (width) width.widthSec = width.widthRows * rec.tau;
  const thresholdUs = selection.thresholdUs ?? autoThresholdUs(rec);
  const coverage = buildCoverage(ds, rec, candidates, thresholdUs);

  // 8) 快速轨迹：标定前帧戳 vs 各候选刻度标定后
  const tracksBefore: TrackReconstruction[] = [];
  const tracksByScale: Record<string, TrackReconstruction[]> = {};
  const pitch = ds.camera.rowPitchMm;
  for (const track of ds.tracks ?? []) {
    tracksBefore.push(reconstructWithPitch(track,
      p => ds.anchor.triggerTime + (p.frame - ds.anchor.frame) * nominalFramePeriod(ds),
      'before-frame', undefined, pitch));
    for (const c of candidates) {
      const recon = reconstructWithPitch(track, p => scaleTime(c, ds, p.frame, p.row), 'after-scale', c.id, pitch);
      (tracksByScale[c.id] ??= []).push(recon);
    }
  }

  const selectedId = preferredSelectedId && candidates.some(c => c.id === preferredSelectedId)
    ? preferredSelectedId : recommendedId;

  return {
    modelId: MODEL_ID, modelConvention: MODEL_CONVENTION,
    selection: { ...selection, thresholdUs },
    candidates, selectedId, recommendedId,
    holdout, checks, coverage, width,
    tracksBefore, tracksAfter: tracksByScale[selectedId] ?? [],
    tracksByScale, analyzedAt: new Date().toISOString(),
  };
}

/** 供 UI 切换选定刻度时取对应轨迹重建 */
export function trackForScale(report: CalibrationReport, scaleId: string): TrackReconstruction[] {
  return report.tracksByScale[scaleId] ?? report.tracksAfter;
}

export { rowFromK };

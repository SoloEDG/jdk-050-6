import { bandShape, extractFrameBands } from './bandWidth';
import type {
  CalibrationDataset, FastTrackRecord, FrameProfile, Pulse, PulseGroup, RowBand,
  ScanDirection, StandalonePulse,
} from '../model/types';

/** 内置示例的“真值”，自检脚本据此核对恢复精度 */
export const DEMO_TRUTH = {
  rows: 120,
  rowPitchMm: 0.1,
  direction: -1 as ScanDirection,          // 真实扫描方向：底→顶
  tau: 100e-6,                     // 每行间隔 100 µs
  width: 60e-6,                    // 曝光宽度 60 µs（wRows=0.6）
  psfSigmaRows: 0.55,              // 光学模糊 σ（行）
  triggerDelay: 50e-6,             // 帧触发沿 → 首行曝光起点的固定延迟（整帧偏移）
  anchorFrame: 4,
  anchorTime: 1.0,                 // 同钟帧触发锚点（s）
  nominalFramePeriod: 0.012,       // 标称帧周期 12 ms
  seed: 20261203,
};

/** 由锚点与触发延迟推出的质心截距：t = A + τ·K（A = T_ref + w/2） */
export function demoIntercept(): number {
  const t = DEMO_TRUTH;
  const tRef = t.anchorTime + t.triggerDelay - t.anchorFrame * t.rows * t.tau;
  return tRef + t.width / 2;
}

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6D2B79F5) | 0;
    let z = Math.imul(state ^ (state >>> 15), 1 | state);
    z = (z + Math.imul(z ^ (z >>> 7), 61 | z)) ^ z;
    return ((z ^ (z >>> 14)) >>> 0) / 4294967296;
  };
}

interface Spec { id: string; frame: number; row: number; amp?: number }

/** 6 个拟合组：12 个脉冲严格落在对角线 r = 8 + 8f 上（跨帧配对），
 *  使顶→底与底→顶两套方向拟合都能小残差解释；配对覆盖 3–5 帧跨度。 */
const FIT_PAIRS: [string, number, number, number, number][] = [
  // [组id, 首脉冲帧, 首脉冲行, 次脉冲帧, 次脉冲行]
  ['G1', 0, 8, 3, 32],
  ['G2', 1, 16, 5, 48],
  ['G3', 2, 24, 7, 64],
  ['G4', 4, 40, 9, 80],
  ['G5', 6, 56, 10, 88],
  ['G6', 8, 72, 11, 96],
];
/** 预留组：帧 4 顶行(r=3) → 帧 5 底行(r=117) 的底/顶卷绕短间隔 */
const HOLDOUT_SPEC: [number, number, number, number] = [4, 3, 5, 117];
/** 独立检验组：帧 14 顶行 → 帧 15 底行卷绕 */
const CHECK_GROUP_SPEC: [number, number, number, number] = [14, 2, 15, 118];
/** 独立单脉冲检验 */
const CHECK_PULSES: Spec[] = [
  { id: 'CK1', frame: 12, row: 60 },
  { id: 'CK2', frame: 15, row: 40 },
];

function buildFrames(specs: Spec[], rng: () => number): FrameProfile[] {
  const t = DEMO_TRUTH;
  const wRows = t.width / t.tau;
  const byFrame = new Map<number, Spec[]>();
  for (const s of specs) {
    const list = byFrame.get(s.frame) ?? [];
    list.push(s);
    byFrame.set(s.frame, list);
  }
  const maxFrame = Math.max(...specs.map(s => s.frame));
  const frames: FrameProfile[] = [];
  for (let f = 0; f <= maxFrame; f++) {
    const rows = Array.from({ length: t.rows }, () => 0.05 + rng() * 0.018 + (rng() - 0.5) * 0.012);
    for (const s of byFrame.get(f) ?? []) {
      const amp = s.amp ?? 1.7 + rng() * 0.7;
      for (let r = 0; r < t.rows; r++) {
        rows[r] += amp * bandShape(r, s.row, wRows, t.psfSigmaRows);
      }
    }
    frames.push({ frame: f, rows: rows.map(v => Math.max(0, v)) });
  }
  return frames;
}

/** 在生成的帧剖面中为指定理论位置匹配检测到的亮带，产出“实测”条带观测 */
function measureBand(frames: FrameProfile[], frame: number, exactRow: number, id: string, jitter: () => number): RowBand {
  void id;
  const profile = frames.find(f => f.frame === frame)?.rows ?? [];
  const detected = extractFrameBands(profile, frame);
  const match = detected
    .map(b => ({ b, d: Math.abs(b.row - exactRow) }))
    .sort((a, c) => a.d - c.d)[0]?.b;
  if (match && Math.abs(match.row - exactRow) <= 3) {
    return {
      frame, row: match.row, widthRows: match.widthRows, peak: match.peak, snr: match.snr,
      sigmaRow: 0.08, profile: match.profile, rowStart: match.rowStart,
    };
  }
  // 兜底：理论位置 + 小幅抖动
  return { frame, row: exactRow + (jitter() - 0.5) * 0.1, widthRows: 1.4, sigmaRow: 0.08 };
}

function buildTrack(rng: () => number): FastTrackRecord {
  const t = DEMO_TRUTH;
  const A = demoIntercept();
  // 快速轨迹在锚点帧（帧 4）内自底行附近单调穿越到顶行附近：
  // 物理 y 连续、不跨帧卷绕；逐行扫描时刻跨度约 9.2 ms，帧戳法会把全部点压成同一时刻。
  const frame = t.anchorFrame;
  const rStart = 106;
  const rEnd = 14;
  const count = 42;
  const xExactAt = (u: number) => 42 + 14 * u + 2.5 * Math.sin(Math.PI * u);
  const points = Array.from({ length: count }, (_, i) => {
    const u = i / (count - 1);
    const rExact = rStart + (rEnd - rStart) * u;
    const kExact = frame * t.rows + (t.direction === 1 ? rExact : t.rows - 1 - rExact);
    const rowObs = rExact + (rng() - 0.5) * 0.16;
    const xMm = xExactAt(u) + (rng() - 0.5) * 0.05;
    return {
      id: `T${String(i + 1).padStart(2, '0')}`,
      xMm: Number(xMm.toFixed(3)),
      frame,
      row: Number(rowObs.toFixed(3)),
      sigmaRow: 0.08,
      trueTime: Number((A + t.tau * kExact).toFixed(9)),
    };
  });
  // 参考速度：精确路径长度 / 精确扫描时间跨度
  let length = 0;
  for (let i = 1; i < count; i++) {
    const u0 = (i - 1) / (count - 1);
    const u1 = i / (count - 1);
    const y0 = (rStart + (rEnd - rStart) * u0) * t.rowPitchMm;
    const y1 = (rStart + (rEnd - rStart) * u1) * t.rowPitchMm;
    length += Math.hypot(xExactAt(u1) - xExactAt(u0), y1 - y0);
  }
  const span = t.tau * Math.abs(
    (t.rows - 1 - rEnd) - (t.rows - 1 - rStart),
  );
  return {
    id: 'FAST-TRACK-1',
    label: '快速穿越轨迹（单帧内 92 行，标定前为帧戳时刻，标定后为逐行时刻）',
    points,
    referenceSpeedMmS: Number((length / span).toFixed(1)),
  };
}

export function createDemoDataset(): CalibrationDataset {
  const rng = mulberry32(DEMO_TRUTH.seed);
  const t = DEMO_TRUTH;
  const A = demoIntercept();
  const timeAt = (frame: number, row: number) => {
    const k = frame * t.rows + (t.direction === 1 ? row : t.rows - 1 - row);
    return A + t.tau * k;
  };

  const allSpecs: Spec[] = [];
  const groups: PulseGroup[] = [];

  for (const [id, fA, rA, fB, rB] of FIT_PAIRS) {
    allSpecs.push({ id: `${id}-A`, frame: fA, row: rA }, { id: `${id}-B`, frame: fB, row: rB });
    groups.push({
      id, title: `拟合组 ${id}`, suggested: 'fit',
      firstEmission: Number(timeAt(fA, rA).toFixed(9)),
      interval: Number((timeAt(fB, rB) - timeAt(fA, rA)).toFixed(9)),
      pulses: [
        { id: `${id}-P1`, order: 1, emission: Number(timeAt(fA, rA).toFixed(9)), band: { frame: fA, row: rA } },
        { id: `${id}-P2`, order: 2, emission: Number(timeAt(fB, rB).toFixed(9)), band: { frame: fB, row: rB } },
      ],
    });
  }

  // 预留卷绕组
  const [hFA, hRA, hFB, hRB] = HOLDOUT_SPEC;
  allSpecs.push({ id: 'H1-A', frame: hFA, row: hRA }, { id: 'H1-B', frame: hFB, row: hRB });
  groups.push({
    id: 'H1', title: '预留定位组 · 底/顶卷绕', suggested: 'holdout',
    firstEmission: Number(timeAt(hFA, hRA).toFixed(9)),
    interval: Number((timeAt(hFB, hRB) - timeAt(hFA, hRA)).toFixed(9)),
    pulses: [
      { id: 'H1-P1', order: 1, emission: Number(timeAt(hFA, hRA).toFixed(9)), band: { frame: hFA, row: hRA } },
      { id: 'H1-P2', order: 2, emission: Number(timeAt(hFB, hRB).toFixed(9)), band: { frame: hFB, row: hRB } },
    ],
  });

  // 独立检验组
  const [cFA, cRA, cFB, cRB] = CHECK_GROUP_SPEC;
  allSpecs.push({ id: 'C1-A', frame: cFA, row: cRA }, { id: 'C1-B', frame: cFB, row: cRB });
  groups.push({
    id: 'C1', title: '独立检验组 · 跨帧卷绕', suggested: 'check',
    firstEmission: Number(timeAt(cFA, cRA).toFixed(9)),
    interval: Number((timeAt(cFB, cRB) - timeAt(cFA, cRA)).toFixed(9)),
    pulses: [
      { id: 'C1-P1', order: 1, emission: Number(timeAt(cFA, cRA).toFixed(9)), band: { frame: cFA, row: cRA } },
      { id: 'C1-P2', order: 2, emission: Number(timeAt(cFB, cRB).toFixed(9)), band: { frame: cFB, row: cRB } },
    ],
  });

  for (const ck of CHECK_PULSES) allSpecs.push(ck);
  const frames = buildFrames(allSpecs, rng);

  // 用“实测”条带替换理论中心（规格统一为 [首帧, 首行, 次帧, 次行]）
  const pairSpecs: Record<string, [number, number, number, number]> = {
    H1: HOLDOUT_SPEC,
    C1: CHECK_GROUP_SPEC,
    ...Object.fromEntries(FIT_PAIRS.map(([id, fA, rA, fB, rB]) => [id, [fA, rA, fB, rB] as [number, number, number, number]])),
  };
  const refine = (pulse: Pulse, exactFrame: number, exactRow: number) => {
    pulse.band = measureBand(frames, exactFrame, exactRow, pulse.id, rng);
  };
  for (const g of groups) {
    const spec = pairSpecs[g.id];
    if (!spec) continue;
    refine(g.pulses[0], spec[0], spec[1]);
    refine(g.pulses[1], spec[2], spec[3]);
  }
  const checks: StandalonePulse[] = CHECK_PULSES.map(ck => ({
    id: ck.id, emission: Number(timeAt(ck.frame, ck.row).toFixed(9)),
    band: measureBand(frames, ck.frame, ck.row, ck.id, rng),
  }));

  const tracks = [buildTrack(rng)];

  return {
    schema: 'line-scan-pulses/v1',
    title: '云室行扫描标定 · 内置双候选示例',
    createdAt: new Date(2026, 11, 3, 9, 0, 0).toISOString(),
    camera: {
      rows: t.rows, columns: 1000, rowPitchMm: t.rowPitchMm, columnPitchMm: 0.1,
      nominalFramePeriod: t.nominalFramePeriod, psfSigmaRows: t.psfSigmaRows,
    },
    anchor: { frame: t.anchorFrame, triggerTime: t.anchorTime, note: '同钟帧触发锚点（帧 4 触发沿）' },
    groups,
    checks,
    tracks,
    frames,
    notes: '6 个拟合组的脉冲沿 (帧,行) 对角线分布，顶→底/底→顶两套刻度均可解释拟合亮带；'
      + 'H1 为未参与拟合的卷绕预留组，用于定位实际亮带与判别方向；C1 与 CK1/CK2 为独立脉冲检验。',
  };
}

export const DEMO_FIT_IDS = FIT_PAIRS.map(p => p[0]);
export const DEMO_HOLDOUT_ID = 'H1';

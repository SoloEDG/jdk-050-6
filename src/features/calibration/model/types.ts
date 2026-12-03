/**
 * 行扫描时钟标定 —— 数据模型
 *
 * 坐标约定（与实现严格一致）：
 * - 传感器行号 r 从画面顶行向底行编号：r = 0 .. rows-1。
 * - 扫描方向 direction：
 *     +1 = 顶→底：扫描步序 j = r（顶行先扫）
 *     -1 = 底→顶：扫描步序 j = rows-1-r（底行先扫）
 * - 跨帧连续扫描坐标 K = frame * rows + j。帧边界处 K 连续，
 *   因而“底行卷回顶行”只是 K 跨越整数帧边界。
 * - 亮带中心对应的发射时刻观测方程：t = intercept + slope * K，
 *   其中 intercept 把帧触发锚点、触发→首行延迟、曝光中心偏移打包为一个截距；
 *   slope 即每行间隔 τ（拟合中允许带符号，物理可行候选要求 slope > 0）。
 */

export type ScanDirection = 1 | -1;

export type PulseRole = 'fit' | 'holdout' | 'check';

/** 一条亮带的观测（可来自行剖面自动检测，也可由外部导入直接给出中心） */
export interface RowBand {
  /** 所在帧序号（标定会话内的全局帧号） */
  frame: number;
  /** 亮带中心行（顶起，可为小数） */
  row: number;
  /** 亮带宽度（行，FWHM 或等效宽度），可选 */
  widthRows?: number;
  peak?: number;
  snr?: number;
  /** 中心测量不确定度（行，1σ），可选 */
  sigmaRow?: number;
  /** 亮带附近的行强度剖面（可选；rowStart 为 profile[0] 对应的行号） */
  profile?: number[];
  rowStart?: number;
}

export interface Pulse {
  id: string;
  /** 1 = 首脉冲（绝对发射时刻已知）；2 = 第二脉冲 */
  order: 1 | 2;
  /** 绝对发射时刻 s；首脉冲以组 firstEmission 为准，此处仅作冗余/校验 */
  emission?: number;
  band: RowBand;
}

/** 一组双脉冲记录：已知首脉冲绝对时刻与两次脉冲间隔 */
export interface PulseGroup {
  id: string;
  title?: string;
  /** 首脉冲绝对发射时刻（同钟，s） */
  firstEmission: number;
  /** 两次脉冲的时间间隔（s，第二脉冲更晚） */
  interval: number;
  /** 固定两项，顺序为 [首脉冲, 第二脉冲] */
  pulses: [Pulse, Pulse];
  /** 建议用途；界面仍可调整拟合/预留划分 */
  suggested?: PulseRole;
}

/** 独立检验脉冲（单脉冲，已知绝对发射时刻） */
export interface StandalonePulse {
  id: string;
  emission: number;
  band: RowBand;
}

/** 一帧的逐行亮度剖面（原始记录，用于回放与曝光宽度拟合） */
export interface FrameProfile {
  frame: number;
  /** 长度 = camera.rows，下标即顶起行号 */
  rows: number[];
}

export interface FastTrackPoint {
  id: string;
  xMm: number;
  /** 空间 y（mm，顶起）；缺省时由 row * rowPitchMm 得到 */
  yMm?: number;
  frame: number;
  row: number;
  sigmaRow?: number;
  /** 示例数据提供的参考真实时刻（s）；真实导入通常没有 */
  trueTime?: number;
}

export interface FastTrackRecord {
  id: string;
  label: string;
  points: FastTrackPoint[];
  /** 参考速度（mm/s，示例真值） */
  referenceSpeedMmS?: number;
}

/** 同钟帧触发锚点：某一帧触发沿的绝对时刻 */
export interface ClockAnchor {
  frame: number;
  triggerTime: number;
  note?: string;
}

export interface CameraInfo {
  /** 每帧行数 N */
  rows: number;
  /** 每行列数（仅轨迹空间坐标参考） */
  columns?: number;
  /** 行间距 mm/行 */
  rowPitchMm: number;
  columnPitchMm?: number;
  /** 相机标称帧周期 s（标定前帧戳法使用） */
  nominalFramePeriod?: number;
  /** 已知光学点扩散 σ（行），可选；无剖面时用于宽度解耦 */
  psfSigmaRows?: number;
}

/** 导入的行扫描脉冲标定数据集（原脉冲） */
export interface CalibrationDataset {
  schema: 'line-scan-pulses/v1';
  title: string;
  createdAt?: string;
  camera: CameraInfo;
  anchor: ClockAnchor;
  /** 多组双脉冲 */
  groups: PulseGroup[];
  /** 独立检验脉冲 */
  checks?: StandalonePulse[];
  /** 快速运动轨迹观测 */
  tracks?: FastTrackRecord[];
  /** 原始逐行帧剖面 */
  frames?: FrameProfile[];
  notes?: string;
}

export type ScaleKind = 'direction-fit' | 'trigger-anchor' | 'naive-frame';

/** 候选绝对刻度（可序列化，存入实验记录） */
export interface CandidateScale {
  id: string;
  label: string;
  kind: ScaleKind;
  /** 该刻度假设的扫描方向 */
  direction: ScanDirection;
  /** 拟合斜率（s/行，带符号；物理可行候选 slope > 0） */
  slope: number;
  /** 每行间隔 |slope|（s） */
  tau: number;
  /** t = intercept + slope * K */
  intercept: number;
  /** 曝光宽度 s（由亮带剖面联合拟合） */
  width: number | null;
  /** 曝光宽度（行） */
  widthRows: number | null;
  widthMethod?: string;
  /** 拟合残差 RMS（行） */
  rmsRows: number;
  /** 拟合残差 RMS（µs） */
  rmsTimeUs: number;
  /** 各组脉冲次序与扫描方向是否一致 */
  orderConsistent: boolean;
  /** 是否通过“可解释当前亮带”的可行性门限 */
  plausible: boolean;
  /** 参与该刻度拟合的组 id */
  fitGroupIds: string[];
  /** naive-frame 使用的帧周期 */
  framePeriod?: number;
  notes: string[];
}

export interface BandError {
  pulseId: string;
  role: 'holdout' | 'check';
  knownTime: number;
  observedFrame: number;
  observedRow: number;
  predictedFrame: number | null;
  predictedRow: number | null;
  /** 全局扫描坐标误差（行，候选自己的 K 坐标） */
  kErrorRows: number | null;
  /** 同一帧内的行误差（行；帧不同则为 null） */
  sameFrameRowError: number | null;
  /** 校正时刻误差（µs，band→time 检验用） */
  timeErrorUs: number | null;
}

export interface CandidateValidation {
  scaleId: string;
  errors: BandError[];
  rmsKRows: number;
  maxAbsKRows: number;
  frameMismatches: number;
  rmsTimeUs: number;
  maxAbsTimeUs: number;
}

export interface HoldoutReport {
  groupId: string;
  byScale: Record<string, CandidateValidation>;
  /** 定位误差最小的候选 */
  winnerId: string;
}

export interface CheckReport {
  pulseIds: string[];
  byScale: Record<string, CandidateValidation>;
  winnerId: string;
}

export interface CoverageRange {
  k0: number;
  k1: number;
  kind: 'constrained' | 'gap' | 'extrapolation' | 'ambiguous';
  label: string;
  frames: number[];
}

export interface FrameDivergence {
  frame: number;
  ranges: { r0: number; r1: number; maxDeltaUs: number }[];
  totalRows: number;
  maxDeltaUs: number;
  thresholdUs: number;
}

export interface CoverageReport {
  domainK0: number;
  domainK1: number;
  domainFrames: [number, number];
  toleranceUs: number;
  /** 有脉冲直接约束的 K 区间（合并后） */
  constrained: { k0: number; k1: number; sources: string[] }[];
  /** 域内但无脉冲覆盖的内插空档 */
  gaps: CoverageRange[];
  /** 外推区间（模型外推，无法由当前脉冲定标） */
  extrapolation: CoverageRange[];
  /** 双候选绝对时刻分歧超阈的区间 */
  ambiguous: CoverageRange[];
  /** 每个相关帧的逐行分歧明细 */
  divergenceByFrame: FrameDivergence[];
  /** 汇总：所有无法定标区间（外推 + 歧义） */
  uncalibratable: CoverageRange[];
}

export interface ReconstructedPoint {
  id: string;
  xMm: number;
  yMm: number;
  frame: number;
  row: number;
  time: number;
  timeRef?: number;
}

export interface TrackReconstruction {
  trackId: string;
  label: string;
  method: 'before-frame' | 'after-scale';
  scaleId?: string;
  points: ReconstructedPoint[];
  /** 路径长度 / 时间跨度（mm/s） */
  speedMmS: number;
  /** 对 x(t)、y(t) 线性回归得到的速度（mm/s） */
  regressionSpeedMmS: number;
  timeSpanMs: number;
  rmsTimeErrorUs: number | null;
  maxTimeErrorUs: number | null;
  referenceSpeedMmS: number | null;
}

export interface WidthFitResult {
  widthRows: number;
  psfSigmaRows: number;
  widthSec: number;
  method: string;
  sse: number;
  bandCount: number;
}

export interface AnalysisSelection {
  fitGroupIds: string[];
  holdoutGroupId: string | null;
  /** 分歧判定阈值 µs；null = 自动（3× 拟合时间残差，下限 20µs） */
  thresholdUs: number | null;
}

export interface CalibrationReport {
  modelId: string;
  modelConvention: string;
  selection: AnalysisSelection;
  candidates: CandidateScale[];
  /** 界面当前选定刻度（记录保存时与 CalibrationRecord.selectedId 一致） */
  selectedId: string;
  /** 预留验证 + 可行性综合推荐 */
  recommendedId: string;
  holdout: HoldoutReport | null;
  checks: CheckReport;
  coverage: CoverageReport;
  width: WidthFitResult | null;
  tracksBefore: TrackReconstruction[];
  tracksAfter: TrackReconstruction[];
  tracksByScale: Record<string, TrackReconstruction[]>;
  analyzedAt: string;
}

/** 可保存/回放的标定实验记录 */
export interface CalibrationRecord {
  kind: 'line-scan-calibration-record';
  version: 1;
  id: string;
  title: string;
  createdAt: string;
  dataset: CalibrationDataset;
  selection: AnalysisSelection;
  selectedId: string;
  report: CalibrationReport;
}

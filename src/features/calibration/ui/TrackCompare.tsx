import { useEffect, useMemo, useState } from 'react';
import { Route } from 'lucide-react';
import type { CalibrationReport, TrackReconstruction } from '../model/types';
import { trackForScale } from '../lib/analyze';
import { formatSpeed, formatUs } from '../lib/format';
import { scaleColor } from './CandidatesPanel';

function lerpColor(a: [number, number, number], b: [number, number, number], u: number): string {
  const k = Math.max(0, Math.min(1, u));
  const r = Math.round(a[0] + (b[0] - a[0]) * k);
  const g = Math.round(a[1] + (b[1] - a[1]) * k);
  const bl = Math.round(a[2] + (b[2] - a[2]) * k);
  return `rgb(${r},${g},${bl})`;
}
const EARLY: [number, number, number] = [61, 126, 166];
const LATE: [number, number, number] = [199, 139, 64];

function SpatialPlot({ recon, title, subtitle }: { recon: TrackReconstruction; title: string; subtitle: string }) {
  const pts = recon.points;
  const xs = pts.map(p => p.xMm);
  const ys = pts.map(p => p.yMm);
  const pad = 1.5;
  const minX = Math.min(...xs) - pad, maxX = Math.max(...xs) + pad;
  const minY = Math.min(...ys) - pad, maxY = Math.max(...ys) + pad;
  const W = 340; const H = 232; const ml = 38; const mr = 12; const mt = 12; const mb = 28;
  const pw = W - ml - mr; const ph = H - mt - mb;
  const s = Math.min(pw / (maxX - minX), ph / (maxY - minY));
  const drawW = (maxX - minX) * s; const drawH = (maxY - minY) * s;
  const ox = ml + (pw - drawW) / 2; const oy = mt + (ph - drawH) / 2;
  const X = (x: number) => ox + (x - minX) * s;
  const Y = (y: number) => oy + (y - minY) * s;
  const tVals = pts.map(p => p.time);
  const tMin = Math.min(...tVals); const tMax = Math.max(...tVals);
  const path = pts.map((p, i) => `${i ? 'L' : 'M'}${X(p.xMm).toFixed(1)},${Y(p.yMm).toFixed(1)}`).join(' ');
  const xTicks = nice(minX, maxX, 3); const yTicks = nice(minY, maxY, 3);
  return <div className="calib-track-plot-card">
    <div className="plot-title"><span>{title}</span><span className="calib-mono">{subtitle}</span></div>
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={title}>
      {xTicks.map((t, i) => <g key={`x${i}`}>
        <line x1={X(t)} y1={oy} x2={X(t)} y2={oy + drawH} stroke="#e6ede8"/>
        <text x={X(t)} y={H - 10} textAnchor="middle" fontSize={9} fill="#526b60" fontFamily="IBM Plex Mono,monospace">{t.toFixed(1)}</text>
      </g>)}
      {yTicks.map((t, i) => <g key={`y${i}`}>
        <line x1={ox} y1={Y(t)} x2={ox + drawW} y2={Y(t)} stroke="#e6ede8"/>
        <text x={ox - 5} y={Y(t) + 3} textAnchor="end" fontSize={9} fill="#526b60" fontFamily="IBM Plex Mono,monospace">{t.toFixed(1)}</text>
      </g>)}
      <rect x={ox} y={oy} width={drawW} height={drawH} fill="none" stroke="#cdd9d1"/>
      <path d={path} fill="none" stroke="#2c4a3e" strokeWidth={1.6} opacity={0.55}/>
      {pts.map((p) => {
        const u = tMax > tMin + 1e-12 ? (p.time - tMin) / (tMax - tMin) : 0.5;
        return <circle key={p.id} cx={X(p.xMm)} cy={Y(p.yMm)} r={3.1} fill={lerpColor(EARLY, LATE, u)} stroke="#fff" strokeWidth={0.8}>
          <title>{`${p.id} · t=${p.time.toFixed(6)} s · (${p.xMm.toFixed(2)}, ${p.yMm.toFixed(2)}) mm`}</title>
        </circle>;
      })}
      <text x={ox + drawW / 2} y={H - 0} textAnchor="middle" fontSize={9} fill="#396653">x / mm</text>
      <text x={12} y={oy + drawH / 2} textAnchor="middle" fontSize={9} fill="#396653" transform={`rotate(-90 12 ${oy + drawH / 2})`}>y / mm（顶起）</text>
    </svg>
  </div>;
}

function nice(min: number, max: number, count: number): number[] {
  const span = max - min || 1;
  const step0 = span / count;
  const mag = 10 ** Math.floor(Math.log10(step0));
  const n = step0 / mag;
  const step = (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * mag;
  const out: number[] = [];
  for (let t = Math.ceil(min / step) * step; t <= max + step * 1e-6; t += step) out.push(Number(t.toFixed(6)));
  return out;
}

function TimeRowChart({ before, after }: { before: TrackReconstruction; after: TrackReconstruction }) {
  const W = 720; const H = 250; const ml = 64; const mr = 16; const mt = 14; const mb = 40;
  const pw = W - ml - mr; const ph = H - mt - mb;
  const rows = [...before.points, ...after.points].map(p => p.row);
  const rMin = Math.min(...rows) - 4; const rMax = Math.max(...rows) + 4;
  const times: number[] = [
    ...before.points.map(p => p.time), ...after.points.map(p => p.time),
    ...after.points.filter(p => p.timeRef !== undefined).map(p => p.timeRef as number),
  ];
  const t0 = Math.min(...times); const t1 = Math.max(...times);
  const spanT = (t1 - t0) || 1e-3;
  const X = (t: number) => ml + ((t - t0) / spanT) * pw;
  const Y = (r: number) => mt + ((r - rMin) / (rMax - rMin)) * ph;
  const toMs = (t: number) => (t - t0) * 1000;
  const seriesPath = (pts: { time: number; row: number }[]) =>
    pts.map((p, i) => `${i ? 'L' : 'M'}${X(p.time).toFixed(1)},${Y(p.row).toFixed(1)}`).join(' ');
  const refPts = after.points.filter(p => p.timeRef !== undefined).map(p => ({ time: p.timeRef as number, row: p.row }));
  const xTicks = nice(0, toMs(t1), 6);
  const yTicks = nice(rMin, rMax, 5);
  return <div className="calib-track-chart">
    <div className="chart-title">时刻–行关系校正图（横轴为相对最早时刻的 ms；蓝→金表示轨迹先后）</div>
    <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', height: 'auto', display: 'block' }} role="img" aria-label="标定前后时刻与行的关系">
      {xTicks.map((ms, i) => <g key={`x${i}`}>
        <line x1={X(t0 + ms / 1000)} y1={mt} x2={X(t0 + ms / 1000)} y2={mt + ph} stroke="#e6ede8"/>
        <text x={X(t0 + ms / 1000)} y={H - 22} textAnchor="middle" fontSize={10} fill="#526b60" fontFamily="IBM Plex Mono,monospace">{ms.toFixed(1)}</text>
      </g>)}
      {yTicks.map((r, i) => <g key={`y${i}`}>
        <line x1={ml} y1={Y(r)} x2={ml + pw} y2={Y(r)} stroke="#e6ede8"/>
        <text x={ml - 7} y={Y(r) + 3.5} textAnchor="end" fontSize={10} fill="#526b60" fontFamily="IBM Plex Mono,monospace">{r.toFixed(0)}</text>
      </g>)}
      <line x1={ml} y1={mt + ph} x2={ml + pw} y2={mt + ph} stroke="#9db3a7"/>
      <text x={ml + pw / 2} y={H - 6} textAnchor="middle" fontSize={11} fill="#396653">相对时间 / ms</text>
      <text x={18} y={mt + ph / 2} textAnchor="middle" fontSize={11} fill="#396653" transform={`rotate(-90 18 ${mt + ph / 2})`}>行号 r</text>
      {/* 参考真值 */}
      <path d={seriesPath(refPts)} fill="none" stroke="#1d312a" strokeWidth={1.6} strokeDasharray="5 4"/>
      {/* 标定前帧戳：全部落在同一时刻 */}
      <path d={seriesPath(before.points)} fill="none" stroke="#8b978f" strokeWidth={1.4}/>
      {before.points.map(p => <circle key={`b${p.id}`} cx={X(p.time)} cy={Y(p.row)} r={2.6} fill="#8b978f"/>)}
      {/* 标定后 */}
      <path d={seriesPath(after.points)} fill="none" stroke="#1f7a5c" strokeWidth={2}/>
      {after.points.map(p => <circle key={`a${p.id}`} cx={X(p.time)} cy={Y(p.row)} r={2.8} fill="#1f7a5c" stroke="#fff" strokeWidth={0.7}/>)}
      <g fontSize={10} fill="#526b60">
        <line x1={ml + 8} y1={mt + 12} x2={ml + 26} y2={mt + 12} stroke="#1d312a" strokeWidth={1.6} strokeDasharray="5 4"/>
        <text x={ml + 31} y={mt + 15.5}>参考时刻</text>
        <line x1={ml + 108} y1={mt + 12} x2={ml + 126} y2={mt + 12} stroke="#8b978f" strokeWidth={1.6}/>
        <text x={ml + 131} y={mt + 15.5}>标定前帧戳</text>
        <line x1={ml + 236} y1={mt + 12} x2={ml + 254} y2={mt + 12} stroke="#1f7a5c" strokeWidth={2}/>
        <text x={ml + 259} y={mt + 15.5}>标定后（选定刻度）</text>
      </g>
    </svg>
  </div>;
}

interface Props { report: CalibrationReport; selectedId: string }

export function TrackCompare({ report, selectedId }: Props) {
  const [scaleId, setScaleId] = useState(selectedId);
  useEffect(() => setScaleId(selectedId), [selectedId]);
  const afterList = useMemo(() => trackForScale(report, scaleId), [report, scaleId]);
  const scale = report.candidates.find(c => c.id === scaleId) ?? report.candidates[0];

  return <section className="calib-card" aria-label="快速轨迹标定前后重建">
    <header><Route size={16}/> 快速移动轨迹 · 标定前后重建
      <span className="spacer"/>
      <select aria-label="轨迹校正使用的刻度" value={scaleId} onChange={e => setScaleId(e.target.value)}
        style={{ fontSize: 11, padding: '3px 5px', maxWidth: 190 }}>
        {report.candidates.map(c => <option key={c.id} value={c.id}>{c.label}</option>)}
      </select>
    </header>
    <div className="calib-body">
      {report.tracksBefore.map((before, i) => {
        const after = afterList.find(t => t.trackId === before.trackId) ?? afterList[i] ?? report.tracksAfter[i];
        if (!after) return null;
        return <div key={before.trackId} style={{ marginBottom: 12 }}>
          <p className="calib-muted" style={{ marginBottom: 8 }}>{before.label}</p>
          <div className="calib-track-stats">
            <div className="calib-stat"><b>标定前速度（帧戳）</b><span>{Number.isFinite(before.speedMmS) ? formatSpeed(before.speedMmS) : '帧内同刻·不可估'}</span></div>
            <div className="calib-stat"><b>标定后速度</b><span style={{ color: scaleColor(scale) }}>{formatSpeed(after.speedMmS)}</span></div>
            <div className="calib-stat"><b>轨迹参考速度</b><span>{formatSpeed(after.referenceSpeedMmS)}</span></div>
            <div className="calib-stat"><b>校正时刻 RMS</b><span>{formatUs(after.rmsTimeErrorUs ?? NaN, 1)}</span></div>
          </div>
          <div className="calib-track-plots">
            <SpatialPlot recon={before} title="标定前重建" subtitle={`帧戳 ${before.timeSpanMs.toFixed(1)} ms 跨度`}/>
            <SpatialPlot recon={after} title="标定后重建" subtitle={`逐行时刻 ${after.timeSpanMs.toFixed(2)} ms`}/>
          </div>
          <TimeRowChart before={before} after={after}/>
        </div>;
      })}
      {report.tracksBefore.length === 0 && <p className="calib-muted">导入的记录中没有快速轨迹观测。</p>}
    </div>
  </section>;
}

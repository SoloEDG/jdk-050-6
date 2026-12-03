import { useEffect, useMemo, useState } from 'react';
import { Clock3 } from 'lucide-react';
import type { CalibrationDataset, CalibrationReport, CandidateScale } from '../model/types';
import { divergenceOnFrame, scaleTime } from '../lib/scanModel';
import { scaleColor } from './CandidatesPanel';

interface PulsePoint { id: string; t: number; row: number; role: 'fit' | 'holdout' | 'check' }

function niceTicks(min: number, max: number, count = 6): number[] {
  const span = max - min || 1;
  const raw = span / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const norm = raw / mag;
  const step = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 5 ? 5 : 10) * mag;
  const first = Math.ceil(min / step) * step;
  const ticks: number[] = [];
  for (let t = first; t <= max + step * 1e-6; t += step) ticks.push(t);
  return ticks;
}

function linePath(scale: CandidateScale, ds: CalibrationDataset, frame: number, x: (t: number) => number, y: (r: number) => number): string {
  const n = ds.camera.rows;
  let d = '';
  for (let r = 0; r < n; r++) {
    const t = scaleTime(scale, ds, frame, r);
    d += `${r === 0 ? 'M' : 'L'}${x(t).toFixed(1)},${y(r).toFixed(1)} `;
  }
  return d;
}

interface Props { dataset: CalibrationDataset; report: CalibrationReport; selectedId: string }

export function TimingDiagram({ dataset, report, selectedId }: Props) {
  const candidates = report.candidates;
  const byId = useMemo(() => Object.fromEntries(candidates.map(c => [c.id, c])), [candidates]);
  const frames = useMemo(() => {
    const set = new Set<number>([dataset.anchor.frame, ...(dataset.frames ?? []).map(f => f.frame)]);
    for (const g of dataset.groups) for (const p of g.pulses) set.add(p.band.frame);
    for (const c of dataset.checks ?? []) set.add(c.band.frame);
    return [...set].sort((a, b) => a - b);
  }, [dataset]);

  const [frameState, setFrameState] = useState(dataset.anchor.frame);
  const frame = frames.includes(frameState) ? frameState : frames[0] ?? dataset.anchor.frame;
  const [pairA, setPairA] = useState(selectedId);
  const [pairB, setPairB] = useState<string>('');
  const [tolUs, setTolUs] = useState(report.coverage.toleranceUs);

  useEffect(() => { setPairA(selectedId); }, [selectedId]);
  useEffect(() => { setTolUs(report.coverage.toleranceUs); }, [report.coverage.toleranceUs]);
  useEffect(() => {
    if (!pairB || !byId[pairB]) {
      const alt = candidates.find(c => c.kind === 'direction-fit' && c.id !== selectedId && c.plausible)
        ?? candidates.find(c => c.kind === 'direction-fit' && c.id !== selectedId)
        ?? candidates.find(c => c.id !== selectedId);
      setPairB(alt?.id ?? candidates[0]?.id ?? '');
    }
  }, [candidates, selectedId, pairB, byId]);

  const scaleA = byId[pairA] ?? candidates[0];
  const scaleB = byId[pairB] ?? candidates[1] ?? candidates[0];

  const pulsePoints = useMemo<PulsePoint[]>(() => {
    const out: PulsePoint[] = [];
    const holdoutId = report.holdout?.groupId ?? report.selection.holdoutGroupId;
    for (const g of dataset.groups) {
      g.pulses.forEach((p, i) => {
        if (p.band.frame !== frame) return;
        const t = i === 0 ? g.firstEmission : g.firstEmission + g.interval;
        const role: PulsePoint['role'] = g.id === holdoutId ? 'holdout'
          : report.selection.fitGroupIds.includes(g.id) ? 'fit' : 'check';
        out.push({ id: p.id, t, row: p.band.row, role });
      });
    }
    for (const c of dataset.checks ?? []) {
      if (c.band.frame !== frame) continue;
      out.push({ id: c.id, t: c.emission, row: c.band.row, role: 'check' });
    }
    return out;
  }, [dataset, frame, report]);

  const divergence = useMemo(
    () => (scaleA && scaleB ? divergenceOnFrame(scaleA, scaleB, dataset, frame, tolUs) : null),
    [scaleA, scaleB, dataset, frame, tolUs],
  );

  // 坐标域
  const W = 760; const H = 470;
  const x0 = 86; const x1 = 724; const y0 = 26; const y1 = 392;
  const n = dataset.camera.rows;
  const y = (r: number) => y0 + (r / Math.max(1, n - 1)) * (y1 - y0);
  const times: number[] = [];
  if (scaleA) for (let r = 0; r < n; r++) times.push(scaleTime(scaleA, dataset, frame, r));
  if (scaleB) for (let r = 0; r < n; r++) times.push(scaleTime(scaleB, dataset, frame, r));
  for (const p of pulsePoints) times.push(p.t);
  let tMin = Math.min(...times); let tMax = Math.max(...times);
  if (!Number.isFinite(tMin)) { tMin = 0; tMax = 1; }
  const pad = (tMax - tMin) * 0.08 || 1e-3;
  tMin -= pad; tMax += pad;
  const x = (t: number) => x0 + ((t - tMin) / (tMax - tMin)) * (x1 - x0);
  const ticks = niceTicks(tMin, tMax, 6);
  const yTicks = [0, 20, 40, 60, 80, 100, n - 1].filter((r, i, arr) => r < n && arr.indexOf(r) === i);

  const shadePaths = useMemo(() => {
    if (!divergence || !scaleA || !scaleB) return [] as string[];
    return divergence.ranges.map(range => {
      const top: string[] = []; const back: string[] = [];
      for (let r = range.r0; r <= range.r1; r++) {
        top.push(`${x(scaleTime(scaleA, dataset, frame, r)).toFixed(1)},${y(r).toFixed(1)}`);
      }
      for (let r = range.r1; r >= range.r0; r--) {
        back.push(`${x(scaleTime(scaleB, dataset, frame, r)).toFixed(1)},${y(r).toFixed(1)}`);
      }
      return `M${top.join(' L')} L${back.join(' L')} Z`;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [divergence, scaleA, scaleB, dataset, frame, tolUs]);

  const roleColor = { fit: '#2f6f9f', holdout: '#d1493b', check: '#8e44ad' } as const;

  return <section className="calib-card" aria-label="绝对时间时序图">
    <header><Clock3 size={16}/> 行–绝对时间时序图 · 双刻度分歧行标注
      <span className="spacer"/>
      <span className="calib-badge good">帧 {frame}</span>
    </header>
    <div className="calib-body">
      <div className="calib-diagram-controls">
        <label>帧
          <select aria-label="选择时序图帧" value={frame} onChange={e => setFrameState(+e.target.value)}>
            {frames.map(f => <option key={f} value={f}>帧 {f}{f === dataset.anchor.frame ? '（锚点）' : ''}</option>)}
          </select>
        </label>
        <label>刻度 A
          <select aria-label="时序图刻度 A" value={pairA} onChange={e => setPairA(e.target.value)}>
            {candidates.map(c => <option key={c.id} value={c.id}>{c.label}</option>)}
          </select>
        </label>
        <label>刻度 B
          <select aria-label="时序图刻度 B" value={pairB} onChange={e => setPairB(e.target.value)}>
            {candidates.map(c => <option key={c.id} value={c.id}>{c.label}</option>)}
          </select>
        </label>
        <label title="两刻度绝对时刻差超过该阈值的行被标为分歧行">分歧阈值
          <input type="range" min={10} max={300} step={5} value={tolUs}
            onChange={e => setTolUs(+e.target.value)} aria-label="分歧阈值微秒"/>
          <span className="calib-mono">{tolUs.toFixed(0)} µs</span>
        </label>
      </div>

      <div className="calib-legend">
        <span><i style={{ background: scaleColor(scaleA), height: 3 }}/>{scaleA.label}</span>
        <span><i style={{ background: scaleColor(scaleB), height: 3 }}/>{scaleB.label}</span>
        <span><i style={{ background: 'rgba(209,73,59,.35)', height: 10, width: 10, borderRadius: 2 }}/>分歧区</span>
        <span><i style={{ background: roleColor.fit, width: 9, height: 9, borderRadius: '50%' }}/>拟合脉冲</span>
        <span><i style={{ background: roleColor.holdout, width: 9, height: 9, borderRadius: '50%' }}/>预留组</span>
        <span><i style={{ background: roleColor.check, width: 9, height: 9, borderRadius: '50%' }}/>独立检验</span>
      </div>

      <div className="calib-svg-wrap">
        <svg className="calib-svg" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`帧 ${frame} 两套刻度的行与绝对时间关系`}>
          {/* 网格 */}
          {ticks.map((t, i) => <g key={`t${i}`}>
            <line x1={x(t)} y1={y0} x2={x(t)} y2={y1} stroke="#dce5df" strokeWidth={1}/>
            <text x={x(t)} y={y1 + 18} textAnchor="middle" fontSize={10} fill="#526b60" fontFamily="IBM Plex Mono, monospace">{t.toFixed(4)}</text>
          </g>)}
          {yTicks.map(r => <g key={`r${r}`}>
            <line x1={x0} y1={y(r)} x2={x1} y2={y(r)} stroke="#e6ede8" strokeWidth={1}/>
            <text x={x0 - 8} y={y(r) + 3.5} textAnchor="end" fontSize={10} fill="#526b60" fontFamily="IBM Plex Mono, monospace">{r}</text>
          </g>)}
          <line x1={x0} y1={y0} x2={x0} y2={y1} stroke="#9db3a7" strokeWidth={1.2}/>
          <line x1={x0} y1={y1} x2={x1} y2={y1} stroke="#9db3a7" strokeWidth={1.2}/>
          <text x={(x0 + x1) / 2} y={H - 8} textAnchor="middle" fontSize={11} fill="#396653">绝对时刻 t / s（与发射钟、帧触发同钟）</text>
          <text x={22} y={(y0 + y1) / 2} textAnchor="middle" fontSize={11} fill="#396653"
            transform={`rotate(-90 22 ${(y0 + y1) / 2})`}>传感器行号 r（顶行 = 0）</text>

          {/* 分歧底色 */}
          {shadePaths.map((d, i) => <path key={`shade${i}`} d={d} fill="rgba(209,73,59,0.16)" stroke="none"/>)}
          {/* 分歧行左侧红标 */}
          {divergence?.ranges.map((rg, i) => (
            <rect key={`mark${i}`} x={x0 - 7} y={y(rg.r0)} width={4} height={Math.max(2, y(rg.r1) - y(rg.r0))}
              fill="#d1493b" rx={1}/>
          ))}

          {/* 候选刻度线 */}
          <path d={linePath(scaleB, dataset, frame, x, y)} fill="none" stroke={scaleColor(scaleB)}
            strokeWidth={selectedId === scaleB.id ? 2.8 : 1.8} strokeDasharray={scaleB.kind === 'naive-frame' ? '6 4' : undefined} opacity={0.95}/>
          <path d={linePath(scaleA, dataset, frame, x, y)} fill="none" stroke={scaleColor(scaleA)}
            strokeWidth={selectedId === scaleA.id ? 2.8 : 1.8}/>

          {/* 脉冲实测点 */}
          {pulsePoints.map(p => <g key={p.id}>
            <title>{`${p.id} · 已知 t=${p.t.toFixed(6)} s · 实测行 ${p.row.toFixed(2)}（${p.role}）`}</title>
            <rect x={x(p.t) - 4.5} y={y(p.row) - 4.5} width={9} height={9}
              transform={`rotate(45 ${x(p.t)} ${y(p.row)})`}
              fill={roleColor[p.role]} stroke="#fff" strokeWidth={1.4}/>
          </g>)}
        </svg>
      </div>

      {divergence && (
        <div className={`calib-divergence-text ${divergence.totalRows === 0 ? 'ok' : ''}`}>
          {divergence.totalRows === 0
            ? <>帧 {frame} 上「{scaleA.label}」与「{scaleB.label}」在全部 {n} 行的绝对时间差均 ≤ {tolUs.toFixed(0)} µs，当前阈值下无分歧行。</>
            : <>
              帧 {frame} 上两套刻度在 <b>{divergence.totalRows}</b> 行给出超过 {tolUs.toFixed(0)} µs 的不同绝对时间（峰值 {divergence.maxDeltaUs.toFixed(0)} µs）：
              <div className="calib-range-chips">
                {divergence.ranges.map((rg, i) => <span className="calib-chip" key={i}>第 {rg.r0}–{rg.r1} 行 · Δt峰 {rg.maxDeltaUs.toFixed(0)}µs</span>)}
              </div>
            </>}
        </div>
      )}
    </div>
  </section>;
}

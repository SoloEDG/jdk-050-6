import { AlertTriangle, MapPinned, MinusCircle } from 'lucide-react';
import type { CalibrationDataset, CalibrationReport } from '../model/types';
import { scanK } from '../lib/scanModel';
import { scaleColor } from './CandidatesPanel';

interface Props { dataset: CalibrationDataset; report: CalibrationReport; selectedId: string }

function ScanStrip({ dataset, report }: Props) {
  const cov = report.coverage;
  const scale = report.candidates.find(c => c.id === report.selectedId) ?? report.candidates[0];
  const W = 760; const H = 178; const ml = 44; const mr = 14;
  const pw = W - ml - mr;
  const k0 = cov.domainK0; const k1 = cov.domainK1;
  const X = (k: number) => ml + ((k - k0) / Math.max(1, k1 - k0)) * pw;
  const [fmin, fmax] = cov.domainFrames;
  const n = dataset.camera.rows;
  const bandMarks: { k: number; role: string; id: string }[] = [];
  const holdoutId = report.holdout?.groupId;
  for (const g of dataset.groups) {
    for (const p of g.pulses) {
      bandMarks.push({
        k: scanK(p.band.frame, p.band.row, scale.direction, n),
        role: g.id === holdoutId ? 'holdout' : report.selection.fitGroupIds.includes(g.id) ? 'fit' : 'check',
        id: p.id,
      });
    }
  }
  for (const c of dataset.checks ?? []) bandMarks.push({ k: scanK(c.band.frame, c.band.row, scale.direction, n), role: 'check', id: c.id });
  const markColor = { fit: '#2f6f9f', holdout: '#d1493b', check: '#8e44ad' } as const;
  const laneY = 118; const laneH = 16;
  return <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', height: 'auto', display: 'block', minWidth: 560 }} role="img"
    aria-label="全局扫描坐标覆盖条">
    {Array.from({ length: fmax - fmin + 1 }, (_, i) => fmin + i).map(f => {
      const a = X(f * n); const b = X((f + 1) * n);
      return <g key={f}>
        <rect x={a} y={30} width={Math.max(1, b - a)} height={78} fill={f % 2 ? '#f3f7f4' : '#eef3ef'} stroke="#d9e2dc" strokeWidth={0.6}/>
        <text x={(a + b) / 2} y={22} textAnchor="middle" fontSize={9.5} fill="#526b60" fontFamily="IBM Plex Mono,monospace">帧 {f}{f === dataset.anchor.frame ? '◆' : ''}</text>
        <line x1={a} y1={30} x2={a} y2={108} stroke="#c4d2c9" strokeWidth={0.8}/>
      </g>;
    })}
    {/* 脉冲条带标记 */}
    {bandMarks.map(m => <g key={m.id}>
      <line x1={X(m.k)} y1={52} x2={X(m.k)} y2={104} stroke={markColor[m.role as keyof typeof markColor]} strokeWidth={1.4} opacity={0.85}/>
      <circle cx={X(m.k)} cy={50} r={3.2} fill={markColor[m.role as keyof typeof markColor]} stroke="#fff" strokeWidth={0.8}>
        <title>{`${m.id} · K=${m.k.toFixed(1)}（${m.role}）`}</title>
      </circle>
    </g>)}
    {/* 覆盖车道 */}
    <rect x={ml} y={laneY} width={pw} height={laneH} rx={3} fill="#e7eee8" stroke="#cdd9d1"/>
    {cov.gaps.map((r, i) => <rect key={`g${i}`} x={X(r.k0)} y={laneY} width={Math.max(1, X(r.k1) - X(r.k0))} height={laneH}
      fill="#f0c674" opacity={0.85}/>)}
    {cov.constrained.map((r, i) => <rect key={`c${i}`} x={X(r.k0)} y={laneY} width={Math.max(1, X(r.k1) - X(r.k0))} height={laneH}
      fill="#2c614d" opacity={0.82}/>)}
    {cov.extrapolation.map((r, i) => <rect key={`e${i}`} x={X(r.k0)} y={laneY} width={Math.max(1, X(r.k1) - X(r.k0))} height={laneH}
      fill="#e08a7c" opacity={0.9}/>)}
    {cov.ambiguous.map((r, i) => <rect key={`a${i}`} x={X(r.k0)} y={laneY + 2} width={Math.max(1, X(r.k1) - X(r.k0))} height={laneH - 4}
      fill="rgba(209,73,59,0.55)"/>)}
    <text x={ml} y={laneY + laneH + 15} fontSize={9.5} fill="#526b60" fontFamily="IBM Plex Mono,monospace">K={k0}（帧 {fmin} 首行步序）</text>
    <text x={ml + pw} y={laneY + laneH + 15} textAnchor="end" fontSize={9.5} fill="#526b60" fontFamily="IBM Plex Mono,monospace">K={k1}（帧 {fmax} 末行步序）</text>
    <text x={ml + pw / 2} y={laneY - 6} textAnchor="middle" fontSize={10} fill="#396653">
      覆盖车道：绿=脉冲直接约束 · 黄=模型内插空档 · 红=外推/双刻度分歧（无法由当前脉冲定标）
    </text>
  </svg>;
}

export function CoveragePanel(props: Props) {
  const { report } = props;
  const cov = report.coverage;
  return <section className="calib-card" aria-label="无法定标区间报告">
    <header><MapPinned size={16}/> 定标覆盖与无法定标区间</header>
    <div className="calib-body">
      <div className="calib-svg-wrap">
        <ScanStrip {...props}/>
      </div>
      <div className="calib-coverage-counts">
        <span className="calib-badge good">直接约束 {cov.constrained.length} 段</span>
        <span className="calib-badge warn">内插空档 {cov.gaps.length} 段</span>
        <span className="calib-badge bad">外推 {cov.extrapolation.length} 段</span>
        <span className="calib-badge bad">候选分歧 {cov.ambiguous.length} 段</span>
        <span className="calib-badge" style={{ background: '#e7eee8', color: '#396653' }}>分歧阈值 {cov.toleranceUs.toFixed(0)} µs</span>
      </div>
      <ul className="calib-coverage-list" aria-label="无法定标区间明细">
        {cov.uncalibratable.map((r, i) => <li key={`u${i}`} className={r.kind}>
          <AlertTriangle size={13} style={{ marginTop: 2, flexShrink: 0 }}/>
          <span>{r.label}</span>
        </li>)}
      </ul>
      {cov.gaps.length > 0 && <details style={{ marginTop: 8 }}>
        <summary className="calib-muted" style={{ cursor: 'pointer', fontSize: 11 }}>查看 {cov.gaps.length} 段仅靠线性模型内插的空档</summary>
        <ul className="calib-coverage-list" style={{ maxHeight: 150 }}>
          {cov.gaps.map((r, i) => <li key={`gap${i}`} className="gap"><MinusCircle size={13} style={{ marginTop: 2, flexShrink: 0 }}/><span>{r.label}</span></li>)}
        </ul>
      </details>}
      <p className="calib-muted" style={{ marginTop: 8 }}>
        结论：外推段与双候选分歧段在当前脉冲集合下不能唯一给出绝对时间，需补充落在这些行区的脉冲；
        内插空档在常数 τ 模型下可给出刻度，但没有直接亮带约束。选定刻度
        <span className="calib-dot" style={{ background: scaleColor(report.candidates.find(c => c.id === props.selectedId) ?? report.candidates[0]), margin: '0 4px' }}/>
        的覆盖坐标用于上图。
      </p>
    </div>
  </section>;
}

import { CheckCircle2, Ruler, ScanLine, Timer, AlertTriangle } from 'lucide-react';
import type { CalibrationReport, CandidateScale } from '../model/types';
import { DIRECTION_LABEL } from '../lib/scanModel';
import { formatTau, formatUs } from '../lib/format';

export function scaleColor(scale: CandidateScale): string {
  switch (scale.id) {
    case 'dir-down': return '#1f7a5c';
    case 'dir-up': return '#c07a2d';
    case 'trigger-anchor': return '#9a5fb0';
    case 'naive-frame': return '#8b978f';
    default: return '#2f6f9f';
  }
}

interface Props {
  report: CalibrationReport;
  selectedId: string;
  onSelect: (id: string) => void;
}

export function CandidatesPanel({ report, selectedId, onSelect }: Props) {
  const selected = report.candidates.find(c => c.id === selectedId) ?? report.candidates.find(c => c.id === report.recommendedId)!;
  const directionCandidates = report.candidates.filter(c => c.kind === 'direction-fit');
  const dualPlausible = directionCandidates.filter(c => c.plausible).length >= 2;
  return <section className="calib-card" aria-label="标定结果与候选绝对刻度">
    <header><ScanLine size={16}/> 扫描时钟标定结果
      <span className="spacer"/>
      {dualPlausible
        ? <span className="calib-badge warn" title="两套方向刻度都能解释拟合亮带，需由预留组判别并在时序图标注分歧行">双候选均可解释</span>
        : <span className="calib-badge good">方向已唯一</span>}
    </header>
    <div className="calib-body">
      <div className="calib-param-row">
        <div className="calib-param"><b>扫描方向</b><span style={{ fontSize: 12.5 }}>{DIRECTION_LABEL[selected.direction].split('（')[0]}</span></div>
        <div className="calib-param"><b>每行间隔 τ</b><span>{formatTau(selected.tau).replace('/行', '')}<small style={{ fontSize: 10 }}> /行</small></span></div>
        <div className="calib-param"><b>曝光宽度 w</b><span>{selected.width !== null ? formatUs(selected.width * 1e6, 1) : '—'}</span></div>
      </div>
      <p className="calib-muted" style={{ marginBottom: 10 }}>
        {selected.widthMethod ? `宽度估计：${selected.widthMethod}。` : ''}
        拟合模型 <span className="calib-mono">{report.modelId}</span>；残差 {formatRowsSafe(selected.rmsRows)} / {formatUs(selected.rmsTimeUs)}。
      </p>
      {report.width && report.width.bandCount > 0 && <p className="calib-muted" style={{ marginBottom: 10 }}>
        曝光宽度由 {report.width.bandCount} 条亮带剖面联合拟合（w ≈ {report.width.widthRows.toFixed(2)} 行，光学 σ ≈ {report.width.psfSigmaRows.toFixed(2)} 行），
        换算 w = τ·w_rows = {formatUs((report.width.widthSec) * 1e6, 1)}。
      </p>}
      <div role="radiogroup" aria-label="选择回放与校正使用的绝对刻度">
        {report.candidates.map(c => (
          <div key={c.id} className="calib-candidate" role="radio" aria-checked={selectedId === c.id}
            tabIndex={0} onClick={() => onSelect(c.id)}
            onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect(c.id); } }}>
            <div className="calib-candidate-head">
              <input type="radio" name="scale" aria-label={`选用 ${c.label}`} checked={selectedId === c.id} readOnly/>
              <span className="calib-dot" style={{ background: scaleColor(c) }}/>
              {c.label}
              <span className="spacer" style={{ marginLeft: 'auto' }}/>
              {c.id === report.recommendedId
                ? <span className="calib-badge good"><CheckCircle2 size={11} style={{ verticalAlign: -1 }}/> 预留验证最优</span>
                : c.plausible
                  ? <span className="calib-badge good">可解释亮带</span>
                  : <span className="calib-badge bad"><AlertTriangle size={11} style={{ verticalAlign: -1 }}/> 不通过</span>}
            </div>
            <div className="cand-stats">
              <span><Ruler size={11} style={{ verticalAlign: -1 }}/> τ {formatTau(c.tau)}</span>
              <span><Timer size={11} style={{ verticalAlign: -1 }}/> 残差 {c.rmsRows.toFixed(3)} 行</span>
              <span>时间残差 {formatUs(c.rmsTimeUs)}</span>
              <span>方向 {c.direction === 1 ? '顶→底' : '底→顶'}{c.orderConsistent ? ' · 次序一致' : ' · 次序冲突'}</span>
            </div>
            <ul className="cand-notes">{c.notes.map((note, i) => <li key={i}>{note}</li>)}</ul>
          </div>
        ))}
      </div>
      <p className="calib-muted" style={{ marginTop: 4 }}>
        选定刻度将用于：时序图高亮、快速轨迹标定后重建、独立脉冲时刻校正与回放时间轴；所有候选都会随记录保存。
      </p>
    </div>
  </section>;
}

function formatRowsSafe(v: number): string {
  return Number.isFinite(v) ? `${v.toFixed(3)} 行` : '不可用';
}

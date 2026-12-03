import { FileJson, FolderUp, Sparkles, Download, ScanLine, Anchor } from 'lucide-react';
import { useRef } from 'react';
import type { AnalysisSelection, CalibrationDataset } from '../model/types';
import { formatSeconds, formatTau } from '../lib/format';

interface Props {
  dataset: CalibrationDataset;
  selection: AnalysisSelection;
  status: string;
  statusError?: boolean;
  onToggleFit: (id: string) => void;
  onSetHoldout: (id: string) => void;
  onImportFile: (file: File) => void;
  onLoadDemo: () => void;
  onExportDataset: () => void;
}

function roleOf(groupId: string, selection: AnalysisSelection): 'fit' | 'holdout' | 'check' {
  if (selection.holdoutGroupId === groupId) return 'holdout';
  if (selection.fitGroupIds.includes(groupId)) return 'fit';
  return 'check';
}

export function PulseDataPanel(props: Props) {
  const { dataset, selection } = props;
  const filePicker = useRef<HTMLInputElement>(null);
  const c = dataset.camera;
  return <section className="calib-card" aria-label="脉冲数据与分组">
    <header><ScanLine size={16}/> 原脉冲数据 · 分组划分
      <span className="spacer"/>
      <button className="icon" title="导入标定 JSON（脉冲数据或标定记录）" aria-label="导入标定文件"
        onClick={() => filePicker.current?.click()} style={{ width: 26, height: 26 }}><FolderUp size={15}/></button>
      <input hidden type="file" accept=".json,application/json" ref={filePicker}
        onChange={e => { const f = e.target.files?.[0]; if (f) props.onImportFile(f); e.target.value = ''; }}/>
    </header>
    <div className="calib-body">
      <div className="calib-meta-grid">
        <div><b>相机行数 N</b><span>{c.rows} 行</span></div>
        <div><b>行间距</b><span>{c.rowPitchMm} mm/行</span></div>
        <div><b>标称帧周期</b><span>{c.nominalFramePeriod ? formatSeconds(c.nominalFramePeriod) : '—'}</span></div>
        <div><b>帧触发锚点</b><span>帧 {dataset.anchor.frame} · {dataset.anchor.triggerTime.toFixed(4)} s</span></div>
      </div>
      <p className="calib-muted" style={{ marginBottom: 9 }}>{dataset.title}</p>
      <div className="calib-actions" style={{ marginBottom: 10 }}>
        <button className="calib-btn primary" onClick={() => filePicker.current?.click()}><FileJson size={14}/>导入脉冲</button>
        <button className="calib-btn" onClick={props.onLoadDemo}><Sparkles size={14}/>载入内置示例</button>
        <button className="calib-btn ghost" onClick={props.onExportDataset}><Download size={14}/>导出原脉冲</button>
      </div>
      <ul className="calib-group-list" aria-label="脉冲组列表">
        {dataset.groups.map(g => {
          const role = roleOf(g.id, selection);
          const [p1, p2] = g.pulses;
          return <li key={g.id} className={`calib-group is-${role}`}>
            <div className="calib-group-head">
              <span className="gid">{g.id}</span>
              <span className={`calib-badge ${role}`}>{role === 'fit' ? '拟合' : role === 'holdout' ? '预留定位' : '独立检验'}</span>
              <span className="gtitle">{g.title ?? ''}</span>
              <span className="calib-role-controls">
                <label title="纳入拟合">
                  <input type="checkbox" aria-label={`将 ${g.id} 纳入拟合`}
                    checked={selection.fitGroupIds.includes(g.id)}
                    onChange={() => props.onToggleFit(g.id)}/>拟合
                </label>
                <label title="设为未用于拟合的预留定位组">
                  <input type="radio" name="holdout-group" aria-label={`将 ${g.id} 设为预留组`}
                    checked={selection.holdoutGroupId === g.id}
                    onChange={() => props.onSetHoldout(g.id)}/>预留
                </label>
              </span>
            </div>
            <div className="calib-group-meta">
              Δt {formatSeconds(g.interval)} · t₁ {g.firstEmission.toFixed(5)} s<br/>
              P1 帧{p1.band.frame}/行{p1.band.row.toFixed(1)} → P2 帧{p2.band.frame}/行{p2.band.row.toFixed(1)}
              {p1.band.widthRows ? ` · 带宽 ${p1.band.widthRows.toFixed(1)} 行` : ''}
            </div>
          </li>;
        })}
      </ul>
      {dataset.checks && dataset.checks.length > 0 && <p className="calib-muted" style={{ marginTop: 8 }}>
        <Anchor size={12} style={{ verticalAlign: -2, marginRight: 4 }}/>
        另有 {dataset.checks.length} 个独立单脉冲（{dataset.checks.map(c => c.id).join('、')}）用于时刻检验。
      </p>}
      <p role="status" className={`calib-status ${props.statusError ? 'error' : ''}`}>{props.status}</p>
      <p className="calib-muted" style={{ marginTop: 8 }}>
        提示：勾选「拟合」的组用于推断方向、每行间隔（{formatTau(1e-4)}量级）与曝光宽度；「预留」组不参与拟合，
        用于把已知时刻反解为实际亮带位置并度量误差；其余组与独立脉冲自动用于校正时刻检验。
      </p>
    </div>
  </section>;
}

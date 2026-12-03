import { BookOpen, Download, Play, Save, Trash2 } from 'lucide-react';
import { useState } from 'react';
import type { CalibrationRecord } from '../model/types';

interface Props {
  records: CalibrationRecord[];
  status: string;
  onSave: (title: string) => void;
  onOpen: (record: CalibrationRecord) => void;
  onDelete: (id: string) => void;
  onDownload: (record: CalibrationRecord) => void;
}

export function RecordLibraryPanel(props: Props) {
  const [title, setTitle] = useState('');
  return <section className="calib-card" aria-label="标定实验记录">
    <header><BookOpen size={16}/> 标定记录（原脉冲 · 候选刻度 · 模型）</header>
    <div className="calib-body">
      <form className="calib-save-form" onSubmit={e => { e.preventDefault(); props.onSave(title); setTitle(''); }}>
        <input aria-label="标定记录名称" placeholder="记录名称，如：020 相机首次行扫标定" maxLength={80}
          value={title} onChange={e => setTitle(e.target.value)}/>
        <button className="calib-btn primary" type="submit" aria-label="保存标定记录"><Save size={14}/>保存</button>
      </form>
      {props.records.length ? <ul className="calib-record-list">
        {props.records.map(rec => {
          const selected = rec.report.candidates.find(c => c.id === rec.selectedId);
          return <li key={rec.id} className="calib-record-entry">
            <button className="calib-record-open" title="恢复该记录并用其选定刻度回放" onClick={() => props.onOpen(rec)}>
              <Play size={13} color="#2c614d"/>
              <span>{rec.title}
                <small>{new Date(rec.createdAt).toLocaleString('zh-CN', { hour12: false })} ·
                  {rec.dataset.groups.length} 组脉冲 · 选定 {selected?.label ?? rec.selectedId}
                  {selected ? ` · τ ${(selected.tau * 1e6).toFixed(1)} µs` : ''}
                </small>
              </span>
            </button>
            <button className="icon" aria-label={`下载记录 ${rec.title}`} title="下载 JSON"
              style={{ width: 26, height: 26 }} onClick={() => props.onDownload(rec)}><Download size={14}/></button>
            <button className="icon" aria-label={`删除记录 ${rec.title}`} title="删除"
              style={{ width: 26, height: 26 }} onClick={() => props.onDelete(rec.id)}><Trash2 size={14}/></button>
          </li>;
        })}
      </ul> : <p className="calib-muted">暂无标定记录。保存后将在本地留存原脉冲、全部候选绝对刻度与所用模型；导入记录可完整恢复并按其选定刻度回放。</p>}
      <p role="status" className="calib-status">{props.status}</p>
    </div>
  </section>;
}

import { useMemo, useState } from 'react';
import { ScanLine, Workflow } from 'lucide-react';
import type {
  AnalysisSelection, CalibrationDataset, CalibrationRecord,
} from '../model/types';
import { analyzeCalibration } from '../lib/analyze';
import { createDemoDataset, DEMO_FIT_IDS, DEMO_HOLDOUT_ID } from '../lib/demoDataset';
import {
  downloadCalibrationRecord, downloadDataset, makeCalibrationRecord,
  parseCalibrationFile, readCalibrationRecords, removeCalibrationRecord,
  upsertCalibrationRecord,
} from '../lib/record';
import '../calibration.css';
import { PulseDataPanel } from './PulseDataPanel';
import { RecordLibraryPanel } from './RecordLibraryPanel';
import { CandidatesPanel } from './CandidatesPanel';
import { TimingDiagram } from './TimingDiagram';
import { ReplayPanel } from './ReplayPanel';
import { VerificationPanel } from './VerificationPanel';
import { TrackCompare } from './TrackCompare';
import { CoveragePanel } from './CoveragePanel';

function defaultSelection(ds: CalibrationDataset): AnalysisSelection {
  const fit = ds.groups.filter(g => g.suggested === 'fit').map(g => g.id);
  const holdout = ds.groups.find(g => g.suggested === 'holdout')?.id ?? null;
  if (fit.length >= 2) return { fitGroupIds: fit, holdoutGroupId: holdout, thresholdUs: null };
  if (ds.groups.length >= 2) {
    const last = ds.groups[ds.groups.length - 1].id;
    return {
      fitGroupIds: ds.groups.slice(0, -1).map(g => g.id),
      holdoutGroupId: holdout ?? last,
      thresholdUs: null,
    };
  }
  return { fitGroupIds: ds.groups.map(g => g.id), holdoutGroupId: null, thresholdUs: null };
}

export function CalibrationView() {
  const [dataset, setDataset] = useState<CalibrationDataset>(() => createDemoDataset());
  const [selection, setSelection] = useState<AnalysisSelection>({
    fitGroupIds: DEMO_FIT_IDS, holdoutGroupId: DEMO_HOLDOUT_ID, thresholdUs: null,
  });
  const [selectedId, setSelectedId] = useState('dir-down');
  const [records, setRecords] = useState<CalibrationRecord[]>(() => readCalibrationRecords());
  const [status, setStatus] = useState('内置示例已载入：6 组拟合脉冲存在方向双解，H1 卷绕组留作定位，C1 与 CK1/CK2 作独立检验。');
  const [statusError, setStatusError] = useState(false);

  const report = useMemo(
    () => analyzeCalibration(dataset, selection, selectedId),
    [dataset, selection, selectedId],
  );

  function notify(message: string, error = false) {
    setStatus(message);
    setStatusError(error);
  }

  function toggleFit(id: string) {
    setSelection(prev => {
      const has = prev.fitGroupIds.includes(id);
      const fitGroupIds = has ? prev.fitGroupIds.filter(x => x !== id) : [...prev.fitGroupIds, id];
      return { ...prev, fitGroupIds, holdoutGroupId: prev.holdoutGroupId === id ? null : prev.holdoutGroupId };
    });
  }

  function setHoldout(id: string) {
    setSelection(prev => ({
      ...prev,
      holdoutGroupId: id,
      fitGroupIds: prev.fitGroupIds.filter(x => x !== id),
    }));
    notify(`已将 ${id} 设为未参与拟合的预留定位组。`);
  }

  async function importFile(file: File) {
    try {
      const parsed = await parseCalibrationFile(file);
      if (parsed.kind === 'record') {
        const rec = parsed.record;
        setDataset(rec.dataset);
        setSelection(rec.selection);
        setSelectedId(rec.selectedId);
        notify(`已恢复标定记录「${rec.title}」：原脉冲、${rec.report.candidates.length} 套候选刻度与模型均已载入，回放采用「${rec.selectedId}」。`);
      } else {
        const sel = defaultSelection(parsed.dataset);
        setDataset(parsed.dataset);
        setSelection(sel);
        setSelectedId('dir-down');
        notify(`已导入脉冲数据「${parsed.dataset.title}」：${parsed.dataset.groups.length} 组双脉冲、${parsed.dataset.checks?.length ?? 0} 个独立脉冲。`);
      }
      setStatusError(false);
    } catch (error) {
      notify(error instanceof Error ? error.message : '导入失败', true);
    }
  }

  function loadDemo() {
    setDataset(createDemoDataset());
    setSelection({ fitGroupIds: DEMO_FIT_IDS, holdoutGroupId: DEMO_HOLDOUT_ID, thresholdUs: null });
    setSelectedId('dir-down');
    notify('已重新载入内置示例：6 组对角线拟合脉冲 + H1 卷绕预留组 + C1/CK 独立检验 + 快速轨迹。');
    setStatusError(false);
  }

  function saveRecord(title: string) {
    try {
      const rec = makeCalibrationRecord(title, dataset, selection, report.selectedId, report);
      setRecords(upsertCalibrationRecord(rec));
      notify(`标定记录「${rec.title}」已保存到本地：含原始脉冲、候选绝对刻度（${report.candidates.length} 套）与模型 ${report.modelId}。`);
      setStatusError(false);
    } catch {
      notify('本地存储空间不足，请使用下载按钮导出记录 JSON。', true);
    }
  }

  function openRecord(rec: CalibrationRecord) {
    setDataset(rec.dataset);
    setSelection(rec.selection);
    setSelectedId(rec.selectedId);
    notify(`已恢复「${rec.title}」，回放与轨迹重建采用选定刻度。`);
    setStatusError(false);
  }

  function deleteRecord(id: string) {
    setRecords(removeCalibrationRecord(id));
    notify('标定记录已删除。');
  }

  return <div className="calib-view">
    <div className="calib-page-head">
      <div>
        <h2><ScanLine size={22} color="#2c614d"/> 云室行扫描时钟标定</h2>
        <p>
          导入同一相机的多组双短脉冲（已知组间隔、首脉冲绝对发射时刻与同钟帧触发锚点），
          推断扫描方向、每行间隔 τ 与曝光宽度 w；用未参与拟合的一组定位实际亮带及误差，
          用独立脉冲校验校正时刻；两套刻度均可解释亮带时，在时序图上逐行标明绝对时间分歧，
          并给出无法定标区间、标定前后的快速轨迹重建与按选定刻度的回放。
        </p>
      </div>
      <div className="calib-actions">
        <span className="calib-btn" style={{ cursor: 'default' }}><Workflow size={14}/> 模型 {report.modelId}</span>
      </div>
    </div>

    <div className="calib-grid">
      <div className="calib-col calib-col-left">
        <PulseDataPanel
          dataset={dataset} selection={selection} status={status} statusError={statusError}
          onToggleFit={toggleFit} onSetHoldout={setHoldout} onImportFile={importFile}
          onLoadDemo={loadDemo} onExportDataset={() => downloadDataset(dataset)}/>
        <RecordLibraryPanel
          records={records} status={status} onSave={saveRecord} onOpen={openRecord}
          onDelete={deleteRecord} onDownload={downloadCalibrationRecord}/>
      </div>

      <div className="calib-col calib-col-center">
        <CandidatesPanel report={report} selectedId={report.selectedId} onSelect={setSelectedId}/>
        <TimingDiagram dataset={dataset} report={report} selectedId={report.selectedId}/>
        <ReplayPanel dataset={dataset} report={report} selectedId={report.selectedId}/>
        <TrackCompare report={report} selectedId={report.selectedId}/>
        <CoveragePanel dataset={dataset} report={report} selectedId={report.selectedId}/>
      </div>

      <div className="calib-col calib-col-right">
        <VerificationPanel report={report} selectedId={report.selectedId}/>
      </div>
    </div>
  </div>;
}

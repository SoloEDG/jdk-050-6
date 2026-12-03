import { Crosshair, ShieldCheck } from 'lucide-react';
import type { CalibrationReport } from '../model/types';
import { formatRows, formatUs } from '../lib/format';
import { scaleColor } from './CandidatesPanel';

interface Props { report: CalibrationReport; selectedId: string }

function errClass(value: number | null, good: number, bad: number): string {
  if (value === null || !Number.isFinite(value)) return '';
  const a = Math.abs(value);
  return a <= good ? 'calib-error-good' : a > bad ? 'calib-error-bad' : '';
}

export function VerificationPanel({ report, selectedId }: Props) {
  const scale = report.candidates.find(c => c.id === selectedId) ?? report.candidates[0];
  const holdout = report.holdout;
  const holdoutValidation = holdout?.byScale[scale.id];
  const checkValidation = report.checks.byScale[scale.id];

  return <section className="calib-card" aria-label="预留定位与独立脉冲检验">
    <header><Crosshair size={16}/> 亮带定位误差与独立脉冲校时</header>
    <div className="calib-body">
      {holdout && holdoutValidation && <>
        <div className="calib-subhead">① 预留组 {holdout.groupId}（未参与拟合）：已知时刻 → 预测实际亮带</div>
        <div className="calib-table-wrap">
          <table className="calib-table">
            <thead><tr><th>脉冲</th><th>已知 t / s</th><th>实测 (帧,行)</th><th>预测 (帧,行)</th><th>K 误差</th><th>同行误差</th></tr></thead>
            <tbody>
              {holdoutValidation.errors.map(e => <tr key={e.pulseId}>
                <td>{e.pulseId}</td>
                <td>{e.knownTime.toFixed(5)}</td>
                <td>{e.observedFrame}, {e.observedRow.toFixed(2)}</td>
                <td>{e.predictedFrame ?? '—'}, {e.predictedRow !== null ? e.predictedRow.toFixed(2) : '—'}</td>
                <td className={errClass(e.kErrorRows, 0.5, 3)}>{e.kErrorRows !== null ? `${e.kErrorRows >= 0 ? '+' : ''}${e.kErrorRows.toFixed(3)}` : '—'}</td>
                <td className={errClass(e.sameFrameRowError, 0.5, 3)}>{e.sameFrameRowError !== null ? `${e.sameFrameRowError >= 0 ? '+' : ''}${e.sameFrameRowError.toFixed(2)}` : e.predictedRow === null ? '不可行' : '跨帧'}</td>
              </tr>)}
            </tbody>
          </table>
        </div>
        <div className="calib-table-wrap" style={{ marginTop: 7 }}>
          <table className="calib-table">
            <thead><tr><th>候选刻度</th><th>定位 RMS</th><th>最大误差</th><th>帧错配</th><th/></tr></thead>
            <tbody>
              {report.candidates.map(c => {
                const v = holdout.byScale[c.id];
                const winner = holdout.winnerId === c.id;
                return <tr key={c.id} className={winner ? 'winner' : ''}>
                  <td><span className="calib-dot" style={{ background: scaleColor(c), marginRight: 5 }}/>{c.label.replace(/^候选 [A-Z] · |^基线 · /, '')}</td>
                  <td className={errClass(v?.rmsKRows ?? null, 0.5, 3)}>{v && Number.isFinite(v.rmsKRows) ? formatRows(v.rmsKRows, 3) : '帧戳法不能定位行'}</td>
                  <td>{v && Number.isFinite(v.maxAbsKRows) ? formatRows(v.maxAbsKRows, 2) : '—'}</td>
                  <td>{v?.frameMismatches ?? '—'}</td>
                  <td>{winner ? <span className="calib-badge good">预留最优</span> : c.id === scale.id ? <span className="calib-badge fit">当前选用</span> : null}</td>
                </tr>;
              })}
            </tbody>
          </table>
        </div>
      </>}

      <div className="calib-subhead"><ShieldCheck size={14}/> ② 独立脉冲（{report.checks.pulseIds.length} 个）：实测亮带 → 校正时刻</div>
      {checkValidation && <div className="calib-table-wrap">
        <table className="calib-table">
          <thead><tr><th>脉冲</th><th>已知 t / s</th><th>校正 t / s</th><th>时刻误差</th></tr></thead>
          <tbody>
            {checkValidation.errors.map(e => <tr key={e.pulseId}>
              <td>{e.pulseId}</td>
              <td>{e.knownTime.toFixed(5)}</td>
              <td>{(e.knownTime + (e.timeErrorUs ?? 0) / 1e6).toFixed(6)}</td>
              <td className={errClass(e.timeErrorUs, 20, 500)}>{formatUs(e.timeErrorUs ?? NaN)}</td>
            </tr>)}
          </tbody>
        </table>
      </div>}
      <div className="calib-table-wrap" style={{ marginTop: 7 }}>
        <table className="calib-table">
          <thead><tr><th>候选刻度</th><th>校时 RMS</th><th>最大绝对误差</th><th/></tr></thead>
          <tbody>
            {report.candidates.map(c => {
              const v = report.checks.byScale[c.id];
              const winner = report.checks.winnerId === c.id;
              return <tr key={c.id} className={winner ? 'winner' : ''}>
                <td><span className="calib-dot" style={{ background: scaleColor(c), marginRight: 5 }}/>{c.label.replace(/^候选 [A-Z] · |^基线 · /, '')}</td>
                <td className={errClass(v?.rmsTimeUs ?? null, 20, 500)}>{formatUs(v?.rmsTimeUs ?? NaN, 2)}</td>
                <td>{formatUs(v?.maxAbsTimeUs ?? NaN, 1)}</td>
                <td>{winner ? <span className="calib-badge good">检验最优</span> : c.id === scale.id ? <span className="calib-badge fit">当前选用</span> : null}</td>
              </tr>;
            })}
          </tbody>
        </table>
      </div>
      <p className="calib-muted" style={{ marginTop: 8 }}>
        说明：预留组只用于「已知时刻反解亮带」的定位考核；独立脉冲（含未参与拟合的 C1 卷绕组与 CK1/CK2）
        只用于「亮带反推时刻」的校时考核，两者方向相反、互不泄露。
      </p>
    </div>
  </section>;
}

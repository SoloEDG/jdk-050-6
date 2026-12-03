import { useEffect, useMemo, useRef, useState } from 'react';
import { Pause, Play, RotateCcw, StepBack, StepForward, Clapperboard } from 'lucide-react';
import type { CalibrationDataset, CalibrationReport } from '../model/types';
import { scaleTime } from '../lib/scanModel';
import { bandShape } from '../lib/bandWidth';
import { formatSeconds } from '../lib/format';

interface Props { dataset: CalibrationDataset; report: CalibrationReport; selectedId: string }

const ROLE_COLOR = { fit: '#2f6f9f', holdout: '#d1493b', check: '#8e44ad' } as const;

export function ReplayPanel({ dataset, report, selectedId }: Props) {
  const cov = report.coverage;
  const scale = report.candidates.find(c => c.id === selectedId) ?? report.candidates.find(c => c.id === report.recommendedId)!;
  const n = dataset.camera.rows;
  const k0 = cov.domainK0; const k1 = cov.domainK1;
  const [kPos, setKPos] = useState(k0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const speedRef = useRef(speed);
  speedRef.current = speed;

  useEffect(() => { setKPos(cov.domainK0); setPlaying(false); }, [dataset, cov.domainK0, cov.domainK1]);

  useEffect(() => {
    if (!playing) return;
    let raf = 0; let last = performance.now();
    const rate = n / 0.8; // 1× 时约 0.8 s 扫完一帧
    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      setKPos(prev => {
        const next = prev + dt * rate * speedRef.current;
        if (next >= k1) { setPlaying(false); return k1; }
        return next;
      });
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, k1, n]);

  const frame = Math.min(cov.domainFrames[1], Math.max(cov.domainFrames[0], Math.floor(kPos / n)));
  const step = kPos - frame * n;
  const rCur = scale.direction === 1 ? step : n - 1 - step;
  const tCur = scale.kind === 'naive-frame'
    ? scaleTime(scale, dataset, frame, rCur)
    : scale.intercept + scale.slope * kPos;

  const frameProfile = dataset.frames?.find(f => f.frame === frame);
  const profile = useMemo(() => {
    if (frameProfile) return frameProfile.rows;
    const arr = Array.from({ length: n }, () => 0.05);
    for (const g of dataset.groups) for (const p of g.pulses) {
      if (p.band.frame === frame) for (let r = 0; r < n; r++) arr[r] += 0.9 * bandShape(r, p.band.row, 0.6, 0.55);
    }
    for (const c of dataset.checks ?? []) {
      if (c.band.frame === frame) for (let r = 0; r < n; r++) arr[r] += 0.9 * bandShape(r, c.band.row, 0.6, 0.55);
    }
    return arr;
  }, [frameProfile, dataset, frame, n]);

  const markers = useMemo(() => {
    const out: { id: string; t: number; role: keyof typeof ROLE_COLOR }[] = [];
    const holdoutId = report.holdout?.groupId;
    for (const g of dataset.groups) {
      g.pulses.forEach((p) => {
        if (p.band.frame === frame) {
          out.push({ id: p.id, t: scaleTime(scale, dataset, p.band.frame, p.band.row),
            role: g.id === holdoutId ? 'holdout' : report.selection.fitGroupIds.includes(g.id) ? 'fit' : 'check' });
        }
      });
    }
    for (const c of dataset.checks ?? []) {
      out.push({ id: c.id, t: scaleTime(scale, dataset, c.band.frame, c.band.row), role: 'check' });
    }
    return out;
  }, [dataset, report, scale, frame]);

  // 时间轴域（全部脉冲的刻度时刻 + 播放端点）
  const timeline = useMemo(() => {
    const ts: number[] = [];
    for (const g of dataset.groups) for (const p of g.pulses) ts.push(scaleTime(scale, dataset, p.band.frame, p.band.row));
    for (const c of dataset.checks ?? []) ts.push(scaleTime(scale, dataset, c.band.frame, c.band.row));
    const tAtK = (k: number) => scale.kind === 'naive-frame'
      ? scaleTime(scale, dataset, Math.floor(k / n), 0)
      : scale.intercept + scale.slope * k;
    ts.push(tAtK(k0), tAtK(k1), tCur);
    let a = Math.min(...ts); let b = Math.max(...ts);
    const pad = (b - a) * 0.05 || 1e-3;
    return { a: a - pad, b: b + pad };
  }, [dataset, scale, k0, k1, n, tCur]);

  const TW = 720; const TH = 118; const ml = 72; const mr = 18; const mt = 16; const mb = 34;
  const pw = TW - ml - mr;
  const TX = (t: number) => ml + ((t - timeline.a) / (timeline.b - timeline.a)) * pw;
  const ticks = niceTicks(timeline.a, timeline.b, 6);

  const stripH = 264; const rowH = stripH / n;

  function stepFrame(delta: number) {
    setPlaying(false);
    setKPos(prev => {
      const f = Math.floor(prev / n);
      const target = Math.min(k1, Math.max(k0, (f + delta) * n));
      return target;
    });
  }

  return <section className="calib-card" aria-label="选定刻度回放">
    <header><Clapperboard size={16}/> 记录回放 · 时间轴采用选定刻度
      <span className="spacer"/>
      <span className="calib-badge good">{scale.label}</span>
    </header>
    <div className="calib-body">
      <div className="calib-replay-layout">
        <div className="calib-camera-strip">
          <svg viewBox={`0 0 224 ${stripH + 16}`} style={{ width: '100%', maxWidth: 224, height: 'auto' }} role="img" aria-label={`帧 ${frame} 行强度剖面与扫描线`}>
            <text x={8} y={11} fontSize={10} fill="#b8dac9" fontFamily="IBM Plex Mono,monospace">FRAME {frame}</text>
            {profile.map((v, r) => {
              const w = 18 + 150 * Math.max(0, Math.min(1, v));
              return <rect key={r} x={34} y={14 + r * rowH} width={w} height={Math.max(0.8, rowH * 0.82)}
                fill={r % 2 ? '#79e8cc' : '#a9eac7'} opacity={0.28 + 0.6 * Math.max(0, Math.min(1, v))}/>;
            })}
            <line x1={30} y1={14 + rCur * rowH + rowH / 2} x2={196} y2={14 + rCur * rowH + rowH / 2}
              stroke="#ff7a6b" strokeWidth={1.4}/>
            <circle cx={30} cy={14 + rCur * rowH + rowH / 2} r={2.6} fill="#ff7a6b"/>
            <text x={200} y={14 + rCur * rowH + rowH / 2 + 3} fontSize={9} fill="#ffb3aa" fontFamily="IBM Plex Mono,monospace">{rCur.toFixed(0)}</text>
          </svg>
        </div>
        <div className="calib-replay-side">
          <div className="calib-replay-controls">
            <button className="calib-btn primary" aria-label={playing ? '暂停回放' : '播放回放'}
              onClick={() => { if (kPos >= k1) setKPos(k0); setPlaying(p => !p); }}>
              {playing ? <Pause size={14}/> : <Play size={14}/>} {playing ? '暂停' : '播放'}
            </button>
            <button className="icon calib-btn" aria-label="回到起点" title="回到起点"
              onClick={() => { setPlaying(false); setKPos(k0); }}><RotateCcw size={14}/></button>
            <button className="icon calib-btn" aria-label="上一帧" title="上一帧" onClick={() => stepFrame(-1)}><StepBack size={14}/></button>
            <button className="icon calib-btn" aria-label="下一帧" title="下一帧" onClick={() => stepFrame(1)}><StepForward size={14}/></button>
            <label className="calib-muted" style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 11 }}>速率
              <select aria-label="回放速率" value={speed} onChange={e => setSpeed(+e.target.value)} style={{ fontSize: 11, padding: '3px 4px' }}>
                <option value={0.25}>0.25×</option><option value={1}>1×</option><option value={2}>2×</option><option value={4}>4×</option>
              </select>
            </label>
          </div>
          <input className="calib-replay-slider" type="range" aria-label="回放扫描位置" min={k0} max={k1} step={1}
            value={Math.round(kPos)} onChange={e => { setPlaying(false); setKPos(+e.target.value); }}/>
          <div className="calib-readout" data-testid="replay-readout">
            帧 {frame} / {cov.domainFrames[0]}–{cov.domainFrames[1]} · 扫描行 r = {rCur.toFixed(1)}（{scale.direction === 1 ? '顶→底' : '底→顶'}）<br/>
            选定刻度绝对时刻 t = {formatSeconds(tCur, 6)}
          </div>
          <div className="calib-svg-wrap">
            <svg viewBox={`0 0 ${TW} ${TH}`} style={{ width: '100%', height: 'auto', minWidth: 480 }} role="img"
              aria-label="按选定刻度映射的脉冲时刻时间轴与回放指针">
              {ticks.map((t, i) => <g key={i}>
                <line x1={TX(t)} y1={mt} x2={TX(t)} y2={TH - mb} stroke="#e6ede8"/>
                <text x={TX(t)} y={TH - 14} textAnchor="middle" fontSize={9.5} fill="#526b60" fontFamily="IBM Plex Mono,monospace">{t.toFixed(4)}</text>
              </g>)}
              <line x1={ml} y1={TH - mb} x2={TW - mr} y2={TH - mb} stroke="#9db3a7"/>
              {markers.map(m => <g key={m.id}>
                <rect x={TX(m.t) - 4} y={TH - mb - 12} width={8} height={8}
                  transform={`rotate(45 ${TX(m.t)} ${TH - mb - 8})`} fill={ROLE_COLOR[m.role]} stroke="#fff" strokeWidth={1}/>
                <title>{`${m.id} 校正时刻 ${m.t.toFixed(6)} s（${m.role}）`}</title>
              </g>)}
              <line x1={TX(tCur)} y1={mt + 4} x2={TX(tCur)} y2={TH - mb} stroke="#d1493b" strokeWidth={1.6}/>
              <circle cx={TX(tCur)} cy={mt + 4} r={3.4} fill="#d1493b"/>
              <text x={ml + pw / 2} y={TH - 2} textAnchor="middle" fontSize={10} fill="#396653">
                回放时间轴（采用选定刻度「{scale.label}」）· 菱形为脉冲亮带校正时刻
              </text>
            </svg>
          </div>
        </div>
      </div>
    </div>
  </section>;
}

function niceTicks(min: number, max: number, count: number): number[] {
  const span = max - min || 1;
  const raw = span / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const norm = raw / mag;
  const step = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 5 ? 5 : 10) * mag;
  const out: number[] = [];
  for (let t = Math.ceil(min / step) * step; t <= max + step * 1e-6; t += step) out.push(t);
  return out;
}

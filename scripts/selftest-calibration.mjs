// 行扫描标定核心自检：打包 src/features/calibration 后对内置示例做端到端数值断言。
// 运行：npm run calib:selftest
import { build } from 'esbuild';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import os from 'node:os';

const root = process.cwd();
const outfile = path.join(os.tmpdir(), `calib-selftest-${process.pid}.cjs`);
await build({
  entryPoints: [path.join(root, 'src/features/calibration/index.ts')],
  bundle: true, format: 'cjs', platform: 'node', outfile, logLevel: 'silent',
});
const C = await import(pathToFileURL(outfile).href);

let failures = 0;
function check(name, condition, detail = '') {
  if (condition) {
    console.log(`  ✓ ${name}${detail ? ` — ${detail}` : ''}`);
  } else {
    failures++;
    console.error(`  ✗ ${name}${detail ? ` — ${detail}` : ''}`);
  }
}
function approx(a, b, rel) {
  return Number.isFinite(a) && Math.abs(a - b) <= Math.max(1e-12, Math.abs(b) * rel);
}

console.log('\n[1] 内置示例数据');
const ds = C.createDemoDataset();
check('8 个脉冲组（6 拟合 + 1 预留 + 1 检验）', ds.groups.length === 8, `got ${ds.groups.length}`);
check('16 帧原始行剖面', ds.frames?.length === 16, `got ${ds.frames?.length}`);
check('2 个独立单脉冲', ds.checks?.length === 2);
check('1 条快速轨迹 / 42 点', ds.tracks?.[0]?.points.length === 42);
check('数据集通过 schema 校验', C.validateDataset(ds));

console.log('\n[2] 拟合与双候选歧义');
const selection = { fitGroupIds: C.DEMO_FIT_IDS, holdoutGroupId: C.DEMO_HOLDOUT_ID, thresholdUs: null };
const report = C.analyzeCalibration(ds, selection);
const byId = Object.fromEntries(report.candidates.map(c => [c.id, c]));
const down = byId['dir-down'];
const up = byId['dir-up'];
const trig = byId['trigger-anchor'];
const naive = byId['naive-frame'];
console.log('  dir-down:', { tauUs: +(down.tau * 1e6).toFixed(3), rmsRows: +down.rmsRows.toFixed(4), plausible: down.plausible, slope: down.slope });
console.log('  dir-up  :', { tauUs: +(up.tau * 1e6).toFixed(3), rmsRows: +up.rmsRows.toFixed(4), plausible: up.plausible });
console.log('  trigger :', { interceptDeltaUs: +((trig.intercept - down.intercept) * 1e6).toFixed(2), rmsTimeUs: +trig.rmsTimeUs.toFixed(2) });
console.log('  naive   :', { rmsTimeUs: +naive.rmsTimeUs.toFixed(1), framePeriodMs: +(naive.framePeriod * 1e3).toFixed(2) });
check('推荐刻度为底→顶 dir-down', report.recommendedId === 'dir-down', report.recommendedId);
check('正确方向 τ ≈ 100 µs/行（误差 < 1%）', approx(down.tau, C.DEMO_TRUTH.tau, 0.01), `${(down.tau * 1e6).toFixed(3)} µs`);
check('正确方向拟合残差 < 0.5 行', down.rmsRows < 0.5, `${down.rmsRows.toFixed(3)} 行`);
check('错误方向（对角线简并）同样通过可行性门限', up.plausible === true, `rms=${up.rmsRows.toFixed(2)}`);
check('错误方向 τ ≈ 87.5 µs/行（对角线斜率比 112/128）', approx(up.tau, 87.5e-6, 0.03), `${(up.tau * 1e6).toFixed(2)} µs`);
check('触发锚点刻度截距差 ≈ −50 µs 触发延迟', approx((trig.intercept - down.intercept) * 1e6, -50, 0.15), `${((trig.intercept - down.intercept) * 1e6).toFixed(1)} µs`);
check('曝光宽度拟合非空且 ≈ 60 µs（±45%）', report.width !== null && approx(report.width.widthSec, 60e-6, 0.45),
  report.width ? `${(report.width.widthSec * 1e6).toFixed(1)} µs（wRows=${report.width.widthRows.toFixed(2)}, psf=${report.width.psfSigmaRows.toFixed(2)}）` : 'null');

console.log('\n[3] 预留组定位（未参与拟合的 H1 卷绕组）');
const ho = report.holdout;
check('预留报告存在且组为 H1', ho?.groupId === 'H1');
const hoDown = ho.byScale['dir-down'];
const hoUp = ho.byScale['dir-up'];
console.log('  H1 dir-down rmsK=', hoDown.rmsKRows.toFixed(3), 'max=', hoDown.maxAbsKRows.toFixed(3), 'frameMiss=', hoDown.frameMismatches);
console.log('  H1 dir-up   rmsK=', hoUp.rmsKRows.toFixed(2), 'max=', hoUp.maxAbsKRows.toFixed(2), 'frameMiss=', hoUp.frameMismatches);
check('预留胜者为 dir-down', ho.winnerId === 'dir-down', ho.winnerId);
check('正确刻度定位误差 RMS < 0.6 行', hoDown.rmsKRows < 0.6, hoDown.rmsKRows.toFixed(3));
check('正确刻度帧归属全部正确', hoDown.frameMismatches === 0);
check('歧义候选在预留组上误差 > 5 行（被判别）', hoUp.rmsKRows > 5, hoUp.rmsKRows.toFixed(2));
check('H1 两条脉冲都有逐脉冲误差记录', hoDown.errors.length === 2 && hoDown.errors.every(e => Number.isFinite(e.kErrorRows)));

console.log('\n[4] 独立脉冲时刻检验（C1 + CK1 + CK2）');
const ck = report.checks;
check('检验脉冲数 = 4', ck.pulseIds.length === 4, ck.pulseIds.join(','));
const ckDown = ck.byScale['dir-down'];
const ckUp = ck.byScale['dir-up'];
console.log('  check dir-down rmsTime=', ckDown.rmsTimeUs.toFixed(2), 'µs max=', ckDown.maxAbsTimeUs.toFixed(2));
console.log('  check dir-up   rmsTime=', ckUp.rmsTimeUs.toFixed(1), 'µs');
check('检验胜者 dir-down', ck.winnerId === 'dir-down', ck.winnerId);
check('校正时刻 RMS 误差 < 30 µs', ckDown.rmsTimeUs < 30, `${ckDown.rmsTimeUs.toFixed(2)} µs`);
check('歧义候选校正误差 > 500 µs', ckUp.rmsTimeUs > 500, `${ckUp.rmsTimeUs.toFixed(0)} µs`);

console.log('\n[5] 覆盖区间与双刻度分歧');
const cov = report.coverage;
console.log('  domain K', cov.domainK0, '..', cov.domainK1, 'frames', cov.domainFrames.join('-'), 'tol', cov.toleranceUs.toFixed(1), 'µs');
console.log('  constrained', cov.constrained.length, 'gaps', cov.gaps.length, 'extrapolation', cov.extrapolation.length, 'ambiguous', cov.ambiguous.length);
check('存在外推/歧义等无法定标区间', cov.uncalibratable.length > 0, `${cov.uncalibratable.length} 段`);
check('覆盖逐帧分歧明细覆盖全部 16 帧', cov.divergenceByFrame.length === 16);
const frame4 = cov.divergenceByFrame.find(d => d.frame === 4);
check('锚点帧 4 存在超阈分歧行段', frame4 && frame4.ranges.length > 0, frame4 ? `${frame4.ranges.length} 段 / ${frame4.totalRows} 行` : 'missing');
check('分歧峰值为毫秒级（斜率差异）', frame4 && frame4.maxDeltaUs > 200, frame4 ? `${frame4.maxDeltaUs.toFixed(0)} µs` : '');

console.log('\n[6] 快速轨迹标定前后重建');
const before = report.tracksBefore[0];
const after = report.tracksAfter[0];
console.log('  before speed=', Number.isFinite(before.speedMmS) ? before.speedMmS.toFixed(0) : 'NaN(同帧戳)',
  'reg=', before.regressionSpeedMmS.toFixed(0), 'rmsTimeErr=', before.rmsTimeErrorUs?.toFixed(0), 'µs span=', before.timeSpanMs.toFixed(2), 'ms');
console.log('  after  speed=', after.speedMmS.toFixed(0), 'mm/s reg=', after.regressionSpeedMmS.toFixed(0),
  'rmsTimeErr=', after.rmsTimeErrorUs?.toFixed(1), 'µs span=', after.timeSpanMs.toFixed(2), 'ms | ref=', ds.tracks[0].referenceSpeedMmS);
check('标定后时刻 RMS 误差 < 40 µs', after.rmsTimeErrorUs !== null && after.rmsTimeErrorUs < 40, `${after.rmsTimeErrorUs?.toFixed(1)} µs`);
check('标定后端点速度接近参考（±3%）', approx(after.speedMmS, ds.tracks[0].referenceSpeedMmS, 0.03),
  `recon ${after.speedMmS.toFixed(0)} vs ref ${ds.tracks[0].referenceSpeedMmS}`);
check('标定后回归速度与参考相差 < 20%', approx(after.regressionSpeedMmS, ds.tracks[0].referenceSpeedMmS, 0.2),
  `reg ${after.regressionSpeedMmS.toFixed(0)}`);
check('标定前帧戳使全部点同刻（跨度 0、速度不可估）', before.timeSpanMs === 0 && Number.isNaN(before.speedMmS), `span=${before.timeSpanMs}`);
check('标定前时刻误差显著更大（RMS > 1000 µs）', before.rmsTimeErrorUs !== null && before.rmsTimeErrorUs > 1000, `${before.rmsTimeErrorUs?.toFixed(0)} µs`);
check('标定后时刻跨度接近真值 9.2 ms', approx(after.timeSpanMs, 9.2, 0.05), `${after.timeSpanMs.toFixed(2)} ms`);
const afterUp = report.tracksByScale['dir-up'][0];
check('切换歧义刻度时轨迹重建随之改变', Math.abs(afterUp.timeSpanMs - after.timeSpanMs) > 0.5, `up span ${afterUp.timeSpanMs.toFixed(2)} vs down ${after.timeSpanMs.toFixed(2)}`);

console.log('\n[7] 坐标卷绕与记录往返');
const wrap = C.rowFromK(5 * 120 + 0.5, -1, 120);
check('K=帧5步序0 → 底行 r=119', wrap.frame === 5 && Math.abs(wrap.row - 118.5) < 1e-9, JSON.stringify(wrap));
const rec = C.makeCalibrationRecord('自检记录', ds, selection, 'dir-down', report);
check('标定记录通过校验', C.validateRecord(rec));
const parsed = JSON.parse(JSON.stringify(rec));
check('记录 JSON 往返后仍通过校验（含 Infinity 降级）', C.validateRecord(parsed));
check('记录保存了原脉冲组数', parsed.dataset.groups.length === 8);
check('记录保存了全部候选刻度', parsed.report.candidates.length === 4);
check('记录选定刻度为 dir-down', parsed.selectedId === 'dir-down');

console.log(`\n${failures === 0 ? '全部自检通过 ✅' : `${failures} 项断言失败 ❌`}\n`);
process.exit(failures === 0 ? 0 : 1);

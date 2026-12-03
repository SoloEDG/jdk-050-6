// 生成可导入的行扫描标定示例数据 JSON（与应用内“载入内置示例”同一数据源）。
// 运行：npm run calib:fixture
import { build } from 'esbuild';
import { pathToFileURL } from 'node:url';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const root = process.cwd();
const outfile = path.join(os.tmpdir(), `calib-fixture-${process.pid}.cjs`);
await build({
  entryPoints: [path.join(root, 'src/features/calibration/index.ts')],
  bundle: true, format: 'cjs', platform: 'node', outfile, logLevel: 'silent',
});
const C = await import(pathToFileURL(outfile).href);
const dataset = C.createDemoDataset();
if (!C.validateDataset(dataset)) throw new Error('生成的示例数据未通过校验');

const payload = JSON.stringify(dataset, null, 2);
const targets = [
  path.join(root, 'examples', 'line-scan-calibration-example.json'),
  path.join(root, 'public', 'examples', 'line-scan-calibration-example.json'),
];
for (const target of targets) {
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, payload, 'utf8');
  console.log('written', target, `(${(payload.length / 1024).toFixed(1)} KB)`);
}
console.log(`groups=${dataset.groups.length} frames=${dataset.frames?.length} checks=${dataset.checks?.length} tracks=${dataset.tracks?.length}`);

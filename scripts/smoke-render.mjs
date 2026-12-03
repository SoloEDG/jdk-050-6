// 渲染冒烟测试：用 react-dom/server 渲染标定工作区与完整 App，捕获渲染期异常并校验关键内容。
// 运行：npm run calib:smoke
import { build } from 'esbuild';
import { pathToFileURL } from 'node:url';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const root = process.cwd();
const entry = `
import { renderToString } from 'react-dom/server';
import { createElement } from 'react';
import { CalibrationView } from ${JSON.stringify(path.join(root, 'src/features/calibration/ui/CalibrationView.tsx'))};
import { App } from ${JSON.stringify(path.join(root, 'src/app/App.tsx'))};

const calibHtml = renderToString(createElement(CalibrationView));
const appHtml = renderToString(createElement(App));
const markers = [
  ['calib-title', '行扫描时钟标定'],
  ['candidate-down', '底→顶扫描刻度'],
  ['candidate-up', '顶→底扫描刻度'],
  ['timing-diagram', '行–绝对时间时序图'],
  ['holdout', '亮带定位误差与独立脉冲校时'],
  ['track', '快速移动轨迹 · 标定前后重建'],
  ['coverage', '定标覆盖与无法定标区间'],
  ['replay', '记录回放 · 时间轴采用选定刻度'],
  ['record', '标定记录（原脉冲 · 候选刻度 · 模型）'],
  ['groups', '原脉冲数据 · 分组划分'],
];
let ok = true;
for (const [name, text] of markers) {
  const found = calibHtml.includes(text);
  console.log((found ? '  ✓' : '  ✗') + ' 标定视图包含「' + text + '」');
  if (!found) ok = false;
}
const appMarkers = ['云室粒子轨迹实验台', '行扫描时钟标定', '轨迹实验台'];
for (const text of appMarkers) {
  const found = appHtml.includes(text);
  console.log((found ? '  ✓' : '  ✗') + ' App 包含「' + text + '」');
  if (!found) ok = false;
}
if (!calibHtml.includes('dir-down') && !calibHtml.includes('候选 B')) {
  console.error('  ✗ 标定 HTML 缺少候选刻度标识'); ok = false;
}
console.log('calibHtml length =', calibHtml.length, ' appHtml length =', appHtml.length);
if (!ok) process.exit(1);
console.log('渲染冒烟通过 ✅');
`;

const cssStub = {
  name: 'css-stub',
  setup(build) {
    build.onLoad({ filter: /\.css$/ }, () => ({ contents: '', loader: 'js' }));
  },
};

const result = await build({
  stdin: { contents: entry, resolveDir: root, loader: 'tsx', sourcefile: 'smoke-entry.tsx' },
  bundle: true, format: 'cjs', platform: 'node', write: false, jsx: 'automatic', logLevel: 'silent',
  plugins: [cssStub],
});
const outfile = path.join(os.tmpdir(), `calib-smoke-${process.pid}.cjs`);
writeFileSync(outfile, result.outputFiles[0].text);
await import(pathToFileURL(outfile).href);

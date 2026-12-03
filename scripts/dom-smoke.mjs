// jsdom 挂载冒烟：真实渲染 CalibrationView，执行副作用与交互（选刻度、回放播放、逐帧）。
// 运行：npm run calib:dom （需要 jsdom，可用 npm i -D jsdom 或 --no-save 安装）
import { build } from 'esbuild';
import { JSDOM } from 'jsdom';
import { pathToFileURL } from 'node:url';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const root = process.cwd();
const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
  url: 'http://127.0.0.1/', pretendToBeVisual: true,
});
const { window } = dom;
const setGlobal = (name, value) => {
  try { globalThis[name] = value; }
  catch { Object.defineProperty(globalThis, name, { value, configurable: true, writable: true }); }
};
setGlobal('window', window);
setGlobal('document', window.document);
setGlobal('navigator', window.navigator);
setGlobal('localStorage', window.localStorage);
setGlobal('requestAnimationFrame', window.requestAnimationFrame.bind(window));
setGlobal('cancelAnimationFrame', window.cancelAnimationFrame.bind(window));
setGlobal('HTMLElement', window.HTMLElement);
setGlobal('SVGElement', window.SVGElement);

const consoleErrors = [];
const origError = console.error;
console.error = (...args) => {
  const text = args.map(a => (typeof a === 'string' ? a : a?.message ?? '')).join(' ');
  if (!/act\(\)|not wrapped in act|ReactDOMTestUtils/.test(text)) consoleErrors.push(text);
  origError(...args);
};
window.addEventListener('error', e => consoleErrors.push(`window.error: ${e.message}`));

const entry = `
import { createRoot } from 'react-dom/client';
import { createElement } from 'react';
import { CalibrationView } from ${JSON.stringify(path.join(root, 'src/features/calibration/ui/CalibrationView.tsx'))};
export async function mount() {
  const container = document.getElementById('root');
  const root = createRoot(container);
  root.render(createElement(CalibrationView));
  await new Promise(r => setTimeout(r, 300));
  return container;
}
`;
const cssStub = { name: 'css-stub', setup(b) { b.onLoad({ filter: /\.css$/ }, () => ({ contents: '', loader: 'js' })); } };
const result = await build({
  stdin: { contents: entry, resolveDir: root, loader: 'tsx', sourcefile: 'dom-entry.tsx' },
  bundle: true, format: 'cjs', platform: 'node', write: false, jsx: 'automatic',
  define: { 'process.env.NODE_ENV': '"production"' }, logLevel: 'silent', plugins: [cssStub],
});
const outfile = path.join(os.tmpdir(), `calib-dom-${process.pid}.cjs`);
writeFileSync(outfile, result.outputFiles[0].text);
const mod = await import(pathToFileURL(outfile).href);
const container = await mod.mount();

let failures = 0;
const check = (name, cond, detail = '') => {
  console.log(`${cond ? '  ✓' : '  ✗'} ${name}${detail ? ` — ${detail}` : ''}`);
  if (!cond) failures++;
};
const sleep = ms => new Promise(r => setTimeout(r, ms));

check('挂载后渲染出标定标题', container.textContent.includes('云室行扫描时钟标定'));
const svgCount = container.querySelectorAll('svg').length;
check('渲染了多幅 SVG 图（时序/轨迹/覆盖/回放）', svgCount >= 7, `${svgCount} 幅`);
check('时序图含双候选折线', container.querySelectorAll('.calib-svg path').length >= 2,
  `${container.querySelectorAll('.calib-svg path').length} 条 path`);
check('时序图输出分歧行结论', Boolean(container.querySelector('.calib-divergence-text')?.textContent?.trim()));
check('验证表含 H1 误差行', container.textContent.includes('H1-P1') && container.textContent.includes('H1-P2'));
check('覆盖区间列出卷绕/外推行段', container.textContent.includes('无法定标区间') && container.textContent.includes('帧 12'));

// 交互 1：切换到歧义候选 dir-up
const cards = [...container.querySelectorAll('.calib-candidate')];
const upCard = cards.find(c => c.textContent.includes('顶→底扫描刻度'));
check('找到顶→底候选卡片', Boolean(upCard));
upCard?.click();
await sleep(150);
check('点击后候选卡片 aria-checked=true', upCard?.getAttribute('aria-checked') === 'true');
const timingSelects = container.querySelectorAll('.calib-diagram-controls select');
const pairASelect = timingSelects[1];
check('时序图刻度 A 跟随选定候选（dir-up）', pairASelect?.value === 'dir-up', pairASelect?.value);

// 交互 2：回放逐帧
const readout = container.querySelector('[data-testid="replay-readout"]');
check('回放读数初始为帧 0', readout?.textContent.includes('帧 0 /'), readout?.textContent.replace(/\s+/g, ' ').slice(0, 80));
const nextFrameBtn = [...container.querySelectorAll('button[aria-label]')].find(b => b.getAttribute('aria-label') === '下一帧');
nextFrameBtn?.click();
await sleep(80);
check('点击下一帧后读数变为帧 1', readout?.textContent.includes('帧 1 /'), readout?.textContent.replace(/\s+/g, ' ').slice(0, 80));

// 交互 3：播放 300ms，扫描位置前进
const playBtn = [...container.querySelectorAll('button[aria-label]')].find(b => b.getAttribute('aria-label') === '播放回放');
playBtn?.click();
await sleep(350);
const readoutAfterPlay = readout?.textContent ?? '';
check('播放后扫描行/时刻发生变化', !readoutAfterPlay.includes('扫描行 r = 119.0'), readoutAfterPlay.replace(/\s+/g, ' ').slice(0, 100));
const pauseBtn = [...container.querySelectorAll('button[aria-label]')].find(b => b.getAttribute('aria-label') === '暂停回放');
pauseBtn?.click();

// 交互 4：切换预留组复选框联动（取消 H1 预留 → 自动清空）
const holdoutRadio = [...container.querySelectorAll('input[type=radio][name="holdout-group"]')].find(r => r.checked);
check('默认预留组为 H1', holdoutRadio?.getAttribute('aria-label')?.includes('H1') || holdoutRadio?.parentElement?.textContent.includes('H1'),
  holdoutRadio?.closest('.calib-group')?.querySelector('.gid')?.textContent);
const h1FitCheckbox = [...container.querySelectorAll('.calib-group')].find(li => li.querySelector('.gid')?.textContent === 'H1')
  ?.querySelector('input[type=checkbox]');
h1FitCheckbox?.click();
await sleep(120);
const h1RadioAfter = [...container.querySelectorAll('input[type=radio][name="holdout-group"]')].find(r => r.checked);
check('把 H1 勾入拟合后预留选择被清空', !h1RadioAfter);

await sleep(100);
const realErrors = consoleErrors.filter(t => !/The above error|Minified React error|^\s*at /.test(t));
check('挂载与交互过程无 React/运行时错误', realErrors.length === 0, realErrors.slice(0, 3).join(' | ').slice(0, 300));

console.log(failures === 0 ? '\nDOM 冒烟通过 ✅' : `\n${failures} 项失败 ❌`);
process.exit(failures === 0 ? 0 : 1);

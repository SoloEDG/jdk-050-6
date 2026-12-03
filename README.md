# 云室粒子轨迹实验台

```sh
npm ci
npm run dev
npm run typecheck
npm run build
```

```sh
docker compose up --build
```

Docker 启动后打开 http://127.0.0.1:8020 。

## 行扫描时钟标定（新增工作台）

顶栏切换到 **「行扫描时钟标定」** 即进入独立标定工作区（URL hash 为 `#calibration` 时可直接打开）。
该模块实现滚动快门（逐行读出）相机的时钟标定，数据模型见
`src/features/calibration/model/types.ts`，核心算法全部为纯函数（`src/features/calibration/lib/`）。

### 物理模型

- 传感器 N 行，顶行 r=0；扫描方向 `direction ∈ {+1 顶→底, -1 底→顶}`，行步序
  `j = direction === 1 ? r : N-1-r`。
- 跨帧连续扫描坐标 `K = frame·N + j`，帧边界处 K 连续，因此「底行卷回顶行 / 相邻帧」
  只是 K 跨越整数帧边界，无需特殊分支。
- 亮带中心对应发射时刻：`t = intercept + τ·K`，其中 τ 为每行间隔，`intercept` 把
  帧触发锚点、触发→首行延迟与曝光半宽打包为整帧偏移（仅对每帧亮带中心相减无法分离这两项）。
- 曝光宽度 w 由多条亮带的行强度剖面联合拟合「矩形曝光窗 × 高斯光学模糊」得到
  （`bandWidth.ts`），`w = τ·w_rows`。

### 工作流（与任务要求逐条对应）

1. **导入多组双短脉冲**：每组给出首脉冲绝对发射时刻 `firstEmission`、两次间隔 `interval`、
   同钟帧触发锚点 `anchor{frame, triggerTime}`，以及每条亮带的帧/行中心（可附行剖面与原始帧剖面）。
   也可直接点 **「载入内置示例」**：确定性生成 8 组脉冲（6 组拟合、H1 卷绕预留、C1 独立检验）、
   2 个独立单脉冲、1 条快速轨迹与 16 帧行剖面。
2. **推断方向 / τ / w**：对两个方向分别做加权最小二乘，给出残差、脉冲次序一致性与可行性门限；
   当两套方向刻度都能解释拟合亮带时，候选面板同时标记「双候选均可解释」。
3. **预留组定位**：H1 不参与拟合，用已知时刻反解预测 (帧,行)，与实测亮带比较 K 域/同行误差；
   内置示例中正确刻度 RMS ≈ 0.01 行，歧义方向 ≈ 119 行，自动选出胜者。
4. **时序图分歧标注**：`TimingDiagram` 在选定帧上叠加任意两套候选的「行→绝对时间」折线，
   对 `|Δt| > 阈值` 的行合并为行段，红色标注并列出 `第 a–b 行 · Δt 峰值`；阈值可手动调节。
5. **独立脉冲校时**：C1 卷绕组 + CK1/CK2 只做「实测亮带 → 校正时刻」检验，
   内置示例选定刻度 RMS ≈ 0.7 µs（歧义方向约 14 ms）。
6. **快速轨迹标定前后重建**：同一轨迹分别用标定前帧触发戳与选定刻度逐行时刻重建，
   给出速度、时刻 RMS、时间–行校正图（标定前所有点压在同一帧戳时刻）。
7. **无法定标区间**：覆盖条与清单区分「脉冲直接约束 / 线性内插空档 / 外推区间 / 双候选分歧区间」，
   并把每个区间翻译为具体的帧与行段。
8. **记录与回放**：标定记录（`CalibrationRecord`）保存原始脉冲数据集、全部候选绝对刻度、
   模型 id 与选定刻度；可存 localStorage、下载/导入 JSON。回放面板的扫描线、相机行剖面与
   时间轴均按当前选定刻度映射，切换候选即刻重映射。

### 导入文件格式

- 脉冲数据集：`{ "schema": "line-scan-pulses/v1", ... }`，示例文件：
  `examples/line-scan-calibration-example.json`（构建时也复制到 `public/examples/`，
  可通过 `/examples/line-scan-calibration-example.json` 下载）。
- 标定记录：`{ "kind": "line-scan-calibration-record", "version": 1, ... }`，
  导入框会自动识别两种格式。校验逻辑见 `src/features/calibration/lib/record.ts`。

### 自检脚本（仅依赖 vite 自带的 esbuild）

```sh
npm run calib:fixture   # 由同一数据源重新生成 examples/ 与 public/examples/ 示例 JSON
npm run calib:selftest  # 纯数值断言：参数恢复、双候选歧义、预留定位、独立校时、覆盖、轨迹、记录往返
npm run calib:smoke     # react-dom/server 渲染冒烟，校验所有面板关键内容
npm run calib:dom       # jsdom 挂载 + 点击/播放/逐帧交互（需先 npm i -D jsdom）
```

内置示例的真值（自检据此核对）：N=120 行、真实方向底→顶、τ=100 µs/行、w=60 µs、
PSF σ=0.55 行、触发延迟 50 µs、锚点帧 4 / 1.000000 s。

## 原实验台功能

粒子源（电子/正电子/α/混合）、磁场布置、探测器阈值/像元/曝光、合成二维成像、
事件链接与曲率电荷识别、轨迹标注、实验记录（localStorage 与 JSON 导入导出）保持不变。

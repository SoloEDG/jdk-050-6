/** 时间/行误差的自适应格式化（内部统一用秒） */
export function formatSeconds(value: number, digits = 4): string {
  if (!Number.isFinite(value)) return '—';
  const abs = Math.abs(value);
  if (abs === 0) return '0 s';
  if (abs < 1e-3) return `${(value * 1e6).toFixed(digits > 2 ? 1 : 0)} µs`;
  if (abs < 1) return `${(value * 1e3).toFixed(3)} ms`;
  return `${value.toFixed(digits)} s`;
}

export function formatUs(value: number, digits = 1): string {
  if (!Number.isFinite(value)) return '—';
  if (Math.abs(value) >= 10000) return `${(value / 1000).toFixed(2)} ms`;
  return `${value.toFixed(digits)} µs`;
}

/** τ（秒/行）的友好显示 */
export function formatTau(tau: number): string {
  if (!Number.isFinite(tau) || tau <= 0) return '—';
  if (tau < 1e-3) return `${(tau * 1e6).toFixed(2)} µs/行`;
  return `${(tau * 1e3).toFixed(3)} ms/行`;
}

export function formatRows(value: number, digits = 2): string {
  if (!Number.isFinite(value)) return '—';
  return `${value.toFixed(digits)} 行`;
}

export function formatSpeed(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  if (Math.abs(value) >= 1000) return `${(value / 1000).toFixed(2)} m/s`;
  return `${value.toFixed(1)} mm/s`;
}

export function formatPercent(value: number): string {
  return `${(value * 100).toFixed(0)}%`;
}

import type {
  CalibrationDataset, CalibrationRecord, CalibrationReport, CandidateScale,
  PulseGroup,
} from '../model/types';

const RECORDS_KEY = 'cloud-chamber-jdk-020:calibration-records:v1';
const DATASET_SCHEMA = 'line-scan-pulses/v1';
const RECORD_KIND = 'line-scan-calibration-record';
const MAX_IMPORT_BYTES = 8 * 1024 * 1024;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function num(value: unknown, min = -Infinity, max = Infinity): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
}
function str(value: unknown, max = 200): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= max;
}

function validateBand(raw: unknown): boolean {
  if (!isObject(raw) || !num(raw.frame, -1000, 100000) || !num(raw.row, -10000, 100000)) return false;
  if (raw.widthRows !== undefined && !num(raw.widthRows, 0, 10000)) return false;
  if (raw.sigmaRow !== undefined && !num(raw.sigmaRow, 0, 1000)) return false;
  if (raw.profile !== undefined && (!Array.isArray(raw.profile) || raw.profile.length > 4096
    || !raw.profile.every(v => typeof v === 'number' && Number.isFinite(v)))) return false;
  return true;
}

function validatePulse(raw: unknown): boolean {
  if (!isObject(raw) || !str(raw.id, 120) || (raw.order !== 1 && raw.order !== 2)) return false;
  if (raw.emission !== undefined && !num(raw.emission, -1e6, 1e6)) return false;
  return validateBand(raw.band);
}

function validateGroup(raw: unknown): raw is PulseGroup {
  if (!isObject(raw) || !str(raw.id, 120) || !num(raw.firstEmission, -1e6, 1e6)
    || !num(raw.interval, 0, 1e6) || !Array.isArray(raw.pulses) || raw.pulses.length !== 2) return false;
  if (!validatePulse(raw.pulses[0]) || !validatePulse(raw.pulses[1])) return false;
  if (raw.pulses[0].order !== 1 || raw.pulses[1].order !== 2) return false;
  if (raw.suggested !== undefined && !['fit', 'holdout', 'check'].includes(String(raw.suggested))) return false;
  return true;
}

export function validateDataset(raw: unknown): raw is CalibrationDataset {
  if (!isObject(raw) || raw.schema !== DATASET_SCHEMA || !str(raw.title, 160)) return false;
  if (!isObject(raw.camera) || !num(raw.camera.rows, 8, 4096) || !num(raw.camera.rowPitchMm, 1e-6, 100)
    || (raw.camera.nominalFramePeriod !== undefined && !num(raw.camera.nominalFramePeriod, 1e-6, 10))) return false;
  const cameraRows = raw.camera.rows;
  if (!isObject(raw.anchor) || !num(raw.anchor.frame, -1000, 100000)
    || !num(raw.anchor.triggerTime, -1e6, 1e6)) return false;
  if (!Array.isArray(raw.groups) || raw.groups.length < 1 || raw.groups.length > 200
    || !raw.groups.every(validateGroup)) return false;
  if (raw.checks !== undefined) {
    if (!Array.isArray(raw.checks) || raw.checks.length > 200 || !raw.checks.every((c: unknown) =>
      isObject(c) && str(c.id, 120) && num(c.emission, -1e6, 1e6) && validateBand(c.band))) return false;
  }
  if (raw.frames !== undefined) {
    if (!Array.isArray(raw.frames) || raw.frames.length > 2000 || !raw.frames.every((f: unknown) =>
      isObject(f) && num(f.frame) && Array.isArray(f.rows) && f.rows.length === cameraRows
      && f.rows.every((v: unknown) => typeof v === 'number' && Number.isFinite(v)))) return false;
  }
  if (raw.tracks !== undefined) {
    if (!Array.isArray(raw.tracks) || raw.tracks.length > 20 || !raw.tracks.every((tr: unknown) =>
      isObject(tr) && str(tr.id, 120) && Array.isArray(tr.points) && tr.points.length <= 2000
      && tr.points.every((p: unknown) => isObject(p) && str(p.id, 120)
        && num(p.xMm, -1e5, 1e5) && num(p.frame, -1000, 100000) && num(p.row, -10000, 100000)))) return false;
  }
  return true;
}

function validateCandidate(raw: unknown): raw is CandidateScale {
  return isObject(raw) && str(raw.id, 80) && str(raw.label, 160)
    && ['direction-fit', 'trigger-anchor', 'naive-frame'].includes(String(raw.kind))
    && (raw.direction === 1 || raw.direction === -1)
    && num(raw.slope, -1, 1) && num(raw.tau, 0, 1) && num(raw.intercept, -1e6, 1e6)
    && num(raw.rmsRows, 0, 1e6) && num(raw.rmsTimeUs, 0, 1e12)
    && typeof raw.plausible === 'boolean' && typeof raw.orderConsistent === 'boolean'
    && Array.isArray(raw.fitGroupIds);
}

export function validateRecord(raw: unknown): raw is CalibrationRecord {
  if (!isObject(raw) || raw.kind !== RECORD_KIND || raw.version !== 1
    || !str(raw.id, 120) || !str(raw.title, 160) || !str(raw.createdAt, 80)
    || !Number.isFinite(Date.parse(String(raw.createdAt)))) return false;
  if (!validateDataset(raw.dataset)) return false;
  if (!isObject(raw.selection) || !Array.isArray(raw.selection.fitGroupIds)
    || !raw.selection.fitGroupIds.every((id: unknown) => typeof id === 'string')) return false;
  if (!str(raw.selectedId, 80)) return false;
  if (!isObject(raw.report) || !Array.isArray(raw.report.candidates)
    || !raw.report.candidates.every(validateCandidate)) return false;
  return true;
}

export type ParsedCalibrationFile =
  | { kind: 'dataset'; dataset: CalibrationDataset }
  | { kind: 'record'; record: CalibrationRecord };

export async function parseCalibrationFile(file: File): Promise<ParsedCalibrationFile> {
  if (file.size > MAX_IMPORT_BYTES) throw new Error('标定文件超过 8 MB');
  let raw: unknown;
  try {
    raw = JSON.parse(await file.text());
  } catch {
    throw new Error('无法解析 JSON 标定文件');
  }
  if (isObject(raw) && raw.kind === RECORD_KIND) {
    if (!validateRecord(raw)) throw new Error('标定记录格式不受支持或内容损坏');
    return { kind: 'record', record: raw };
  }
  if (validateDataset(raw)) return { kind: 'dataset', dataset: raw };
  throw new Error('未识别的行扫描标定数据（需要 line-scan-pulses/v1 或标定记录）');
}

export function downloadJson(filename: string, payload: unknown): void {
  const url = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadCalibrationRecord(record: CalibrationRecord): void {
  downloadJson(`line-scan-calibration-${record.id}.json`, record);
}

export function downloadDataset(dataset: CalibrationDataset): void {
  downloadJson(`line-scan-pulses-${dataset.title.replace(/[^\w一-龥-]+/g, '_').slice(0, 40)}.json`, dataset);
}

export function readCalibrationRecords(): CalibrationRecord[] {
  try {
    const data: unknown = JSON.parse(localStorage.getItem(RECORDS_KEY) ?? '[]');
    if (!Array.isArray(data)) return [];
    return data.filter(validateRecord).slice(0, 10);
  } catch {
    return [];
  }
}

export function writeCalibrationRecords(records: CalibrationRecord[]): void {
  localStorage.setItem(RECORDS_KEY, JSON.stringify(records.slice(0, 10)));
}

export function upsertCalibrationRecord(record: CalibrationRecord): CalibrationRecord[] {
  const records = [record, ...readCalibrationRecords().filter(r => r.id !== record.id)].slice(0, 10);
  writeCalibrationRecords(records);
  return records;
}

export function removeCalibrationRecord(id: string): CalibrationRecord[] {
  const records = readCalibrationRecords().filter(r => r.id !== id);
  writeCalibrationRecords(records);
  return records;
}

export function makeCalibrationRecord(
  title: string, dataset: CalibrationDataset, selection: CalibrationRecord['selection'],
  selectedId: string, report: CalibrationReport,
): CalibrationRecord {
  return {
    kind: RECORD_KIND, version: 1,
    id: crypto.randomUUID(),
    title: title.trim() || `行扫描标定 ${new Date().toLocaleString('zh-CN')}`,
    createdAt: new Date().toISOString(),
    dataset: structuredClone(dataset),
    selection: structuredClone(selection),
    selectedId,
    report: structuredClone(report),
  };
}

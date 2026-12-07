// 时间基准：世界时钟零点为 2026-12-07 00:00，内部一律用“分钟（可为小数）”表示。
export const EPOCH = Date.UTC(2026, 11, 7, 0, 0, 0);

export function fmt(min) {
  if (!Number.isFinite(min)) return '--:--';
  const m = Math.round(min);
  const hh = Math.floor(m / 60);
  const mm = Math.abs(m % 60);
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

export function fmtDur(min) {
  if (!Number.isFinite(min)) return '—';
  const m = Math.round(min);
  if (m < 60) return `${m}分`;
  return `${Math.floor(m / 60)}时${String(m % 60).padStart(2, '0')}分`;
}

export function clockLabel(min) {
  const d = Math.floor(min / 1440);
  return `第${d + 1}天 ${fmt(min - d * 1440)}`;
}

export function diff(a, b) {
  return a - b;
}

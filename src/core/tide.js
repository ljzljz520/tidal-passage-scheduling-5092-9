// 潮位曲线：level(t) = base + amp * cos(2π(t-offset)/period)
// 潮区在 level >= threshold 时对对应航段开放，开放区间通过反余弦解析式枚举。
export class TideCurve {
  constructor({ id, name, base, amp, offset, period = 720 }) {
    this.id = id;
    this.name = name;
    this.base = base;
    this.amp = amp;
    this.offset = offset;
    this.period = period;
  }

  level(t) {
    const w = (2 * Math.PI) / this.period;
    return this.base + this.amp * Math.cos(w * (t - this.offset));
  }

  // 单个周期内的开放窗口（未裁剪），k 为周期序号
  rawWindow(k, threshold) {
    const x = (threshold - this.base) / this.amp;
    if (x >= 1) return null; // 永远不开放
    if (x <= -1) return { start: -Infinity, end: Infinity }; // 恒开放
    const w = (2 * Math.PI) / this.period;
    const alpha = Math.acos(x) / w;
    return {
      start: this.offset - alpha + k * this.period,
      end: this.offset + alpha + k * this.period,
    };
  }

  windowsBetween(lo, hi, threshold) {
    const out = [];
    const k0 = Math.floor((lo - this.offset) / this.period) - 1;
    const k1 = Math.ceil((hi - this.offset) / this.period) + 1;
    for (let k = k0; k <= k1; k++) {
      const win = this.rawWindow(k, threshold);
      if (!win) return [];
      const s = Math.max(win.start, lo);
      const e = Math.min(win.end, hi);
      if (e > s) out.push({ start: s, end: e });
    }
    return out;
  }

  // 返回 after 之后仍可利用的第一个窗口（窗口起点可能早于 after，调用方自行裁剪）
  nextWindow(after, threshold) {
    const k0 = Math.floor((after - this.offset) / this.period) - 1;
    for (let k = k0; k < k0 + 8; k++) {
      const win = this.rawWindow(k, threshold);
      if (!win) return null;
      if (win.end > after) return win;
    }
    return null;
  }
}

// 判断区间 [s, e] 是否完全落在潮窗内（闭合边界视为可通行）
export function fullyInside(curve, threshold, s, e) {
  return curve.level(s) >= threshold - 1e-9 && curve.level(e) >= threshold - 1e-9 &&
    curve.windowsBetween(s, e, threshold).some((w) => w.start <= s + 1e-9 && w.end >= e - 1e-9);
}

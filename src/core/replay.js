// 重放两艘船实际靠岸时刻：合并世界时钟事件与计划，按时间轴回放并诊断无可行时刻的原因。
export class Replay {
  constructor(clock) {
    this.clock = clock;
  }

  // 实际靠岸时刻表：每条航班取其计划终点时刻；若被阻塞则给出阻塞原因
  dockingTimes() {
    const out = [];
    for (const f of this.clock.flights.values()) {
      out.push({
        flightId: f.id,
        boatId: f.boatId,
        routeId: f.routeId,
        launchedAt: f.launchedAt,
        departure: f.plan.departure,
        scheduledArrival: f.plan.arrival,
        actualDockAt: f.actualDockAt,
        waits: f.waits,
        state: f.state,
      });
    }
    return out.sort((a, b) => (a.actualDockAt ?? a.scheduledArrival) - (b.actualDockAt ?? b.scheduledArrival));
  }

  // 按分钟步进重放，产出时间轴事件（用于 GUI 回放动画与审计）
  *timeline({ from = null, to = null, step = 15 } = {}) {
    let t = from ?? this.clock.flights.size ? Math.min(...[...this.clock.flights.values()].map((f) => f.launchedAt)) : this.clock.now;
    const end = to ?? Math.max(0, ...this.dockingTimes().map((d) => d.actualDockAt ?? d.scheduledArrival));
    while (t <= end + 1e-9) {
      const dockNow = this.dockingTimes().filter((d) => Math.abs((d.actualDockAt ?? Infinity) - t) < 1e-9);
      yield { t, dockings: dockNow };
      t += step;
    }
  }

  // 对一次失败的发船尝试做归因（无可行时刻原因）
  explainAttempt(fn) {
    try {
      const r = fn();
      return { feasible: true, result: r };
    } catch (e) {
      return { feasible: false, code: e.code, detail: e.detail, message: e.message };
    }
  }
}

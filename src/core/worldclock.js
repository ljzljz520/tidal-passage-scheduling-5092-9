// 世界时钟：统一时间轴，使用者拨动钟面并下达离港/撤销指令。
// 逐航班候航长度 = 该航班在当前视图（时钟刻度）下累计的等候分钟数。
import { planRoute } from './planner.js';
export class WorldClock {
  constructor(network, fleet, { start = 360, step = 15 } = {}) {
    this.network = network;
    this.fleet = fleet;
    this.now = start;
    this.step = step;
    this.flights = new Map(); // flightId -> { boatId, routeId, plan, state, waits:[{from,until}], ... }
    this.events = [];
  }

  tick(delta = this.step) {
    this.now += delta;
    this.fleet.advance(this.now);
    this._refreshFlights();
    return this.now;
  }

  setClock(t) {
    const prev = this.now;
    this.now = t;
    this.fleet.advance(t);
    this._refreshFlights();
    this._event({ type: 'clock-jump', from: prev, to: t });
    return t;
  }

  _refreshFlights() {
    for (const f of this.flights.values()) {
      if (f.state === 'in-flight' && this.now >= f.plan.arrival - 1e-9) {
        f.state = 'docked';
        f.actualDockAt = f.plan.arrival;
        this._event({ type: 'docked', flightId: f.id, t: this.now, actualDockAt: f.plan.arrival });
      }
    }
  }

  _event(ev) {
    this.events.push({ t: this.now, ...ev });
  }

  // 离港：规划即消费泊位承诺；离港后承诺转为在途占用
  launch(flightId, boatId, route, opts = {}) {
    const plan = planRoute(this.network, this.fleet, boatId, route, this.now, opts);
    this.fleet.markDeparted(boatId, this.now);
    const waits = plan.schedule
      .filter((s) => s.wait > 1e-9)
      .map((s) => ({ at: s.waitAt, from: s.waitAt, until: s.enter, duration: s.wait, leg: s.leg.id }));
    const flight = {
      id: flightId,
      boatId,
      routeId: route.id,
      plan,
      state: 'in-flight',
      launchedAt: this.now,
      waits,
      actualDockAt: null,
      cancelled: false,
    };
    this.flights.set(flightId, flight);
    this._event({ type: 'launch', flightId, boatId, routeId: route.id, departure: plan.departure });
    return flight;
  }

  cancelBerth(flightId, commitmentId) {
    const f = this.flights.get(flightId);
    const departed = f ? this.fleet.isDeparted(f.boatId) : false;
    const c = this.fleet.cancel(commitmentId, this.now);
    this._event({
      type: departed ? 'late-cancel' : 'refund-cancel',
      flightId,
      commitmentId,
      state: c.state,
      occupyEnd: c.occupyEnd,
    });
    return c;
  }

  // 逐航班候航长度：视图时钟 now 下，该航班已经历的累计等候分钟
  waitLength(flightId) {
    const f = this.flights.get(flightId);
    if (!f) return 0;
    return f.waits.reduce((sum, w) => {
      const visibleUntil = Math.min(w.until, Math.max(this.now, w.from));
      return sum + Math.max(0, visibleUntil - w.from);
    }, 0);
  }

  waitTable() {
    return [...this.flights.values()].map((f) => ({
      flightId: f.id,
      boatId: f.boatId,
      routeId: f.routeId,
      state: f.state,
      launchedAt: f.launchedAt,
      actualDockAt: f.actualDockAt,
      waitLength: this.waitLength(f.id),
      plannedWait: f.plan.totalWait,
    }));
  }
}

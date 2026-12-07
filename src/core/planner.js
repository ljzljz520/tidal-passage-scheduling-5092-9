import { fullyInside } from './tide.js';
import { Fleet } from './fleet.js';

const MAX_SKIPS = 60;
const EPS = 1e-9;

export class InfeasibleError extends Error {
  constructor(reason, detail = {}) {
    super(reason);
    this.name = 'InfeasibleError';
    this.code = reason;
    this.detail = detail;
  }
}

// 逐段规划一条航路：每段要么整段落在潮窗内直接走，要么在安全等候点/可停靠泊位候航。
// 泊位承诺通过 fleet.request 即时消费；已存在的承诺（第二艘船）会约束可选窗口。
export function planRoute(network, fleet, boatId, route, ready, { horizon = 60 * 48, maxSkips = MAX_SKIPS } = {}) {
  const legs = route.legs(network);
  let t = ready;
  const schedule = [];
  const berthIds = [];
  let totalWait = 0;

  for (const leg of legs) {
    const curve = network.tides.get(leg.tideZone);
    const wp = network.waypoints.get(leg.to);
    let chosen = null;
    let skip = 0;
    let lastReason = null;

    while (skip <= maxSkips) {
      const win = curve.nextWindow(t, leg.threshold);
      if (!win) throw new InfeasibleError('NO_WINDOW_EVER', { leg: leg.id });
      const depart = Math.max(t, win.start);
      if (depart + leg.duration > win.end + EPS) {
        lastReason = { type: 'window-too-short', window: win, need: leg.duration, leg: leg.id };
        t = Math.max(t, win.end);
        skip++;
        continue;
      }
      if (!fullyInside(curve, leg.threshold, depart, depart + leg.duration)) {
        t = Math.max(t, win.end);
        skip++;
        continue;
      }
      // 终点需要泊位：检查 [depart, arrive] 的占用
      if (wp && wp.quay) {
        const check = fleet.freeAt(wp.id, depart, depart + leg.duration);
        if (!check.ok) {
          lastReason = { type: 'berth-full', waypoint: wp.id, window: win, leg: leg.id };
          t = Math.max(t, win.end);
          skip++;
          continue;
        }
        const bid = fleet.request(boatId, wp.id, depart, depart + leg.duration, ready);
        berthIds.push(bid);
      }
      chosen = { leg, enter: depart, exit: depart + leg.duration, window: { start: win.start, end: win.end } };
      break;
    }

    if (!chosen) {
      throw new InfeasibleError(
        lastReason?.type === 'berth-full' ? 'NO_FREE_BERTH' : 'NO_FEASIBLE_WINDOW',
        { leg: leg.id, horizon, ...(lastReason || {}) },
      );
    }

    const wait = chosen.enter - t;
    totalWait += wait;
    schedule.push({ ...chosen, waitAt: t, wait });
    t = chosen.exit;
    if (t > ready + horizon) throw new InfeasibleError('HORIZON_EXCEEDED', { leg: leg.id, t });
  }

  return {
    routeId: route.id,
    boatId,
    departure: schedule[0].enter,
    arrival: schedule[schedule.length - 1].exit,
    schedule,
    berthIds,
    totalWait,
    ready,
  };
}

// 来回航程：去程 + 返程（同一航路反向），turnaround 为靠岸掉头缓冲。
export function planRoundTrip(network, fleet, boatId, route, ready, turnaround = 10, opts = {}) {
  const outbound = planRoute(network, fleet, boatId, route, ready, opts);
  const revRoute = route.reversed(network);
  const backReady = outbound.arrival + turnaround;
  const inbound = planRoute(network, fleet, boatId, revRoute, backReady, opts);
  return {
    boatId,
    outbound,
    inbound,
    departure: outbound.departure,
    returnArrival: inbound.arrival,
    totalWait: outbound.totalWait + inbound.totalWait,
    berthIds: [...outbound.berthIds, ...inbound.berthIds],
  };
}

// 两窗错开 quarter 分钟，寻找最短可行等待：枚举两窗边界组合作为候选发船时刻。
export function shortestFeasibleWait(network, boatId, route, ready, windowsByZone, { turnaround = 10, maxCandidates = 120 } = {}) {
  const legs = [...route.legs(network), ...route.reversed(network).legs(network)];
  const candidates = new Set([ready]);
  for (const zoneId of Object.keys(windowsByZone)) {
    for (const w of windowsByZone[zoneId]) {
      candidates.add(w.start);
      candidates.add(Math.max(ready, w.start));
    }
  }
  const sorted = [...candidates].filter((c) => c >= ready - EPS).sort((a, b) => a - b).slice(0, maxCandidates);

  let best = null;
  const tried = [];
  for (const candidate of sorted) {
    const probe = new Fleet(network);
    try {
      const rt = planRoundTrip(network, probe, boatId, route, candidate, turnaround);
      const preWait = rt.departure - candidate;
      tried.push({ candidate, feasible: true, totalWait: rt.totalWait, preWait });
      if (!best || rt.totalWait < best.plan.totalWait) best = { start: candidate, plan: rt, preWait };
    } catch (e) {
      tried.push({ candidate, feasible: false, reason: e.code });
    }
  }
  if (!best) throw new InfeasibleError('NO_FEASIBLE_START', { tried });
  return { ...best, tried };
}

// 无可行时刻归因
export function diagnose(network, fleet, boatId, route, ready, opts) {
  try {
    const plan = planRoute(network, fleet, boatId, route, ready, opts);
    return { feasible: true, plan };
  } catch (e) {
    if (!(e instanceof InfeasibleError)) throw e;
    return { feasible: false, reason: e.code, detail: e.detail, explain: explainReason(e.code, e.detail, network) };
  }
}

export function explainReason(code, detail, network) {
  switch (code) {
    case 'NO_WINDOW_EVER':
      return `航段 ${detail.leg} 的潮位曲线永远达不到开放阈值，无任何潮窗。`;
    case 'NO_FEASIBLE_WINDOW':
      return `航段 ${detail.leg} 的潮窗宽度不足以容纳航段时长（需 ${detail.need} 分钟），所有窗口都被跳过。`;
    case 'NO_FREE_BERTH':
      return `航段 ${detail.leg} 虽有潮窗，但终点泊位 ${network.waypoints.get(detail.waypoint)?.name ?? detail.waypoint} 在对应时段均被占用。`;
    case 'HORIZON_EXCEEDED':
      return `可行时刻超出规划视界（第 ${detail.leg} 段时已到 ${detail.t} 分钟）。`;
    default:
      return code;
  }
}

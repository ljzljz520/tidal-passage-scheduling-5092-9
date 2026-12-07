import { Fleet } from './fleet.js';
import { planRoundTrip, diagnose } from './planner.js';
import { compareLocalVsWhole } from './zones.js';

// 由浅滩渡口日历推导期望值：逐航路的来回航程候航长度与可行性，供回归用例固化。
export function expectedWaitTable(buildCalendar, { ready = 360, turnaround = 10 } = {}) {
  const cal = buildCalendar();
  const rows = [];
  for (const route of cal.network.routes.values()) {
    const fleet = new Fleet(cal.network);
    const diag = diagnose(cal.network, fleet, 'probe', route, ready);
    if (!diag.feasible) {
      rows.push({ routeId: route.id, feasible: false, reason: diag.reason, waitLength: null });
      continue;
    }
    const rt = planRoundTrip(cal.network, new Fleet(cal.network), 'probe', route, ready, turnaround);
    rows.push({
      routeId: route.id,
      feasible: true,
      departure: rt.departure,
      returnArrival: rt.returnArrival,
      waitLength: rt.totalWait,
      outboundWait: rt.outbound.totalWait,
      inboundWait: rt.inbound.totalWait,
    });
  }
  return rows;
}

// 只改日历的一处输入（path 指向参数，如 'tides.A.offset'），并排核对逐航班候航长度。
export function perturbOneInput(buildCalendar, baseParams, path, value, opts = {}) {
  const before = expectedWaitTable(() => buildCalendar(cloneParams(baseParams)), opts);
  const params2 = cloneParams(baseParams);
  setPath(params2, path, value);
  const after = expectedWaitTable(() => buildCalendar(params2), opts);
  return {
    changed: { path, from: getPath(baseParams, path), to: value },
    before,
    after,
    diff: after.map((row, i) => ({
      routeId: row.routeId,
      waitBefore: before[i].waitLength,
      waitAfter: row.waitLength,
      delta: (row.waitLength ?? NaN) - (before[i].waitLength ?? NaN),
      feasibleBefore: before[i].feasible,
      feasibleAfter: row.feasible,
    })),
  };
}

// 局部 vs 整段可行的期望快照
export function expectedZoneSnapshot(buildCalendar, routeId, ready = 360, horizon = 2880) {
  const cal = buildCalendar();
  const route = cal.network.routes.get(routeId);
  return compareLocalVsWhole(cal.network, route, ready, horizon);
}

function cloneParams(p) {
  return structuredClone(p);
}

function getPath(obj, path) {
  return path.split('.').reduce((o, k) => o[k], obj);
}

function setPath(obj, path, value) {
  const keys = path.split('.');
  const last = keys.pop();
  const target = keys.reduce((o, k) => o[k], obj);
  target[last] = value;
}

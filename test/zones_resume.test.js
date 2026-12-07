import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildCalendar } from '../src/core/calendar.js';
import { Fleet } from '../src/core/fleet.js';
import { planRoute } from '../src/core/planner.js';
import { localLegFeasibility, wholeRouteFeasibility, compareLocalVsWhole } from '../src/core/zones.js';
import { createSavepoint, resumeFromSavepoint, replayPassage, makePassageRecord } from '../src/core/resume.js';
import { fmt } from '../src/core/time.js';

test('多潮区：每段局部可行与整段可行可能不一致', () => {
  const { network, ready } = buildCalendar();
  const route = network.routes.get('short');
  const cmp = compareLocalVsWhole(network, route, ready);
  // S2 局部看在 ready 后很快就有窗口，但整段必须等 S1 抵达并候航后才能衔接
  const s2 = cmp.rows.find((r) => r.leg === 'S2');
  assert.equal(s2.locallyFeasible, true);
  assert.ok(s2.earliestLocalEnter <= cmp.whole.traversed[1].enter,
    '局部最早时刻不晚于整段衔接时刻，证明二者口径不一致');
  assert.equal(cmp.whole.feasible, true);
});

test('整段不可行时给出阻塞航段、可走航程与安全等候点', () => {
  const cal = buildCalendar();
  // B 区潮窗收窄到容不下 30 分钟航段：S2 局部也不可行，S1 仍是可走航程
  const params = {
    ...cal.params,
    tides: { ...cal.params.tides, B: { ...cal.params.tides.B, amp: 0.3, base: 2.0 } },
  };
  const cal2 = buildCalendar(params);
  const res = wholeRouteFeasibility(cal2.network, cal2.network.routes.get('short'), cal2.ready, { horizon: 480 });
  assert.equal(res.feasible, false);
  assert.equal(res.blockedAt, 'S2');
  assert.equal(res.traversed.length, 1, 'S1 仍是可走航程');
  assert.equal(res.traversed[0].leg, 'S1');
});

test('局部可行但整段衔接失败：阻塞在前段抵达之后的窗口错配', () => {
  const cal = buildCalendar();
  // 让 S1 航段极长，抵达中央时本周期 B 窗已关闭；拉长视界后局部仍有下一周期窗口
  const params = {
    ...cal.params,
    legMinutes: { ...cal.params.legMinutes, short1: 200 },
  };
  const cal2 = buildCalendar(params);
  const localS2 = localLegFeasibility(cal2.network,
    cal2.network.routes.get('short').legs(cal2.network)[1], cal2.ready, 1440);
  const res = wholeRouteFeasibility(cal2.network, cal2.network.routes.get('short'), cal2.ready, { horizon: 600 });
  assert.ok(localS2.length > 0, 'S2 从起点看局部可行');
  assert.equal(res.feasible, false);
  assert.equal(res.blockedAt, 'S2');
});

test('安全等候点被标注，外礁不可等候', () => {
  const { network } = buildCalendar();
  const safe = network.safeWaitingPoints(network.routes.get('long')).map((w) => w.id);
  assert.ok(safe.includes('N'));
  assert.ok(!safe.includes('R'));
});

test('途中存点续行：已过水域保留可追溯记录，余段重新验算', () => {
  const { network, ready } = buildCalendar();
  const fleet = new Fleet(network);
  const plan = planRoute(network, fleet, '船甲', network.routes.get('short'), ready);
  const boundary = plan.schedule[0].exit; // 抵达中央沙洲时存盘
  const sp = createSavepoint(network, plan, boundary);
  assert.equal(sp.passed.length, 1);
  assert.equal(sp.passed[0].leg, 'S1');
  assert.ok(sp.passed[0].window, '保留当时潮窗快照');
  assert.equal(sp.passed[0].status, 'passed');

  // 余段从稍晚时刻续行，重新验算 S2
  const out = resumeFromSavepoint(network, new Fleet(network), sp, boundary + 20);
  assert.equal(out.resumed, true);
  assert.equal(out.passed.length, 1, '已过水域不重算');
  assert.equal(out.tailPlan.schedule[0].leg.id, 'S2');
  assert.ok(out.tailPlan.schedule[0].enter >= boundary + 20 - 1e-9);
});

test('存点不能落在水域中途，只能在航段边界', () => {
  const { network, ready } = buildCalendar();
  const plan = planRoute(network, new Fleet(network), '船甲', network.routes.get('short'), ready);
  const mid = (plan.schedule[0].enter + plan.schedule[0].exit) / 2;
  assert.throws(() => createSavepoint(network, plan, mid), /存点/);
});

test('续行时若余段潮窗已关闭，返回失败原因且已过记录仍在', () => {
  const cal = buildCalendar();
  const plan = planRoute(cal.network, new Fleet(cal.network), '船甲', cal.network.routes.get('short'), cal.ready);
  const boundary = plan.schedule[0].exit;
  const sp = createSavepoint(cal.network, plan, boundary);
  // 极晚续行 + 短视界，余段无窗
  const out = resumeFromSavepoint(cal.network, new Fleet(cal.network), sp, boundary + 5000, { horizon: 10 });
  assert.equal(out.resumed, false);
  assert.ok(out.reason);
  assert.equal(out.passed.length, 1);
});

test('重放通过记录，还原实际靠岸时刻', () => {
  const { network, ready } = buildCalendar();
  const plan = planRoute(network, new Fleet(network), '船甲', network.routes.get('short'), ready);
  const passed = plan.schedule.map((s) =>
    makePassageRecord(s.leg, s.enter, s.exit, network.tides.get(s.leg.tideZone)));
  const replay = replayPassage(passed);
  assert.deepEqual(replay.map((r) => r.actualDockAt), plan.schedule.map((s) => s.exit));
});

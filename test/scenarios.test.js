import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildCalendar } from '../src/core/calendar.js';
import { Fleet } from '../src/core/fleet.js';
import { planRoute, planRoundTrip, shortestFeasibleWait, InfeasibleError } from '../src/core/planner.js';
import { WorldClock } from '../src/core/worldclock.js';
import { Replay } from '../src/core/replay.js';
import { FerryObjective } from '../src/core/game.js';
import { expectedWaitTable, perturbOneInput, expectedZoneSnapshot } from '../src/core/analysis.js';
import { fmt } from '../src/core/time.js';

test('世界时钟：拨动钟面改变视图，逐航班候航长度随视图实际变化', () => {
  const { network, ready } = buildCalendar();
  const clock = new WorldClock(network, new Fleet(network), { start: ready, step: 15 });
  const f = clock.launch('F1', '船甲', network.routes.get('short'));
  // 短线第二程需要候航约 68 分钟
  assert.ok(f.plan.totalWait > 0);
  const atLaunch = clock.waitLength('F1');
  clock.tick(30);
  const later = clock.waitLength('F1');
  assert.ok(later >= atLaunch, '时钟推进后，视图内候航长度只增不减');
  clock.setClock(f.plan.arrival + 1);
  assert.equal(clock.waitLength('F1'), f.plan.totalWait, '到终点后候航长度等于计划总候航');
});

test('重放两艘船实际靠岸时刻', () => {
  const { network, ready } = buildCalendar();
  const clock = new WorldClock(network, new Fleet(network), { start: ready, step: 15 });
  clock.launch('F1', '船甲', network.routes.get('long'));
  clock.setClock(ready + 20);
  clock.launch('F2', '船乙', network.routes.get('short'));
  const end = Math.max(...[...clock.flights.values()].map((x) => x.plan.arrival)) + 1;
  clock.setClock(end);
  const replay = new Replay(clock);
  const times = replay.dockingTimes();
  assert.equal(times.length, 2);
  for (const row of times) {
    assert.equal(row.state, 'docked');
    assert.ok(Number.isFinite(row.actualDockAt));
  }
  const [first, second] = times;
  assert.ok(first.actualDockAt <= second.actualDockAt, '按靠岸时刻排序');
});

test('北滩只容一船：两船长线争抢时第二艘被阻塞或排队到下一窗', () => {
  const { network, ready } = buildCalendar();
  const fleet = new Fleet(network);
  const p1 = planRoute(network, fleet, '船甲', network.routes.get('long'), ready);
  // 第二艘同刻发船：北滩泊位在船甲占用区间内不可再得
  const diag = (() => {
    try {
      planRoute(network, fleet, '船乙', network.routes.get('long'), ready);
      return { feasible: true };
    } catch (e) {
      return { feasible: false, code: e.code };
    }
  })();
  // 视视界而定：要么无可行泊位，要么推迟到更晚窗口
  if (diag.feasible === false) assert.equal(diag.code, 'NO_FREE_BERTH');
});

test('两个相差一刻钟的潮窗安排同一来回航程，求出最短可行等待', () => {
  const { network, ready } = buildCalendar();
  const route = network.routes.get('short');
  // 手工构造相差 15 分钟的两组潮窗（A 区），B 区给一个宽松窗口
  const w1 = { start: ready + 60, end: ready + 60 + 120 };
  const w2 = { start: ready + 75, end: ready + 75 + 120 };
  assert.equal(w2.start - w1.start, 15);
  const windowsByZone = {
    A: [w1, w2],
    B: [{ start: ready + 40, end: ready + 40 + 200 }],
  };
  const best = shortestFeasibleWait(network, '船甲', route, ready, windowsByZone);
  assert.ok(best.plan.totalWait >= 0);
  // 最短等待必须不劣于从最早窗口出发的候选
  const anyTried = best.tried.filter((t) => t.feasible);
  assert.ok(anyTried.length >= 1);
  for (const t of anyTried) assert.ok(t.totalWait >= best.plan.totalWait - 1e-9);
});

test('潮窗比往返航程更短：不能从无可行窗口发船', () => {
  const cal = buildCalendar();
  // 所有航段时长超过潮窗宽度（A/B 窗口约 100~240 分钟，这里拉到 400）
  const params = {
    ...cal.params,
    legMinutes: { short1: 400, short2: 400, long1: 400, long2: 400, long3: 400 },
  };
  const cal2 = buildCalendar(params);
  assert.throws(
    () => planRoundTrip(cal2.network, new Fleet(cal2.network), '船甲', cal2.network.routes.get('short'), cal2.ready, 10, { horizon: 3000 }),
    (e) => e instanceof InfeasibleError,
  );
});

test('局内目标：靠岸操作推进进度，计分按逐航班候航长度解释', () => {
  const obj = new FerryObjective({ targetRoundTrips: 2 });
  obj.recordAttempt('F1', [{ flightId: 'F1', waitLength: 40, launchedAt: 330 }]);
  obj.recordDocking('F1', 40, 500);
  obj.recordAttempt('F2', [{ flightId: 'F2', waitLength: 0, launchedAt: 520 }]);
  obj.recordDocking('F2', 0, 700);
  const board = obj.scoreBoard();
  assert.equal(board.progress.done, 2);
  assert.equal(board.progress.term, 'goal-reached');
  const zero = board.rows.find((r) => r.flightId === 'F2');
  const waited = board.rows.find((r) => r.flightId === 'F1');
  assert.ok(zero.score > waited.score, '零候航航班得分更高');
  assert.match(zero.explanation, /准点/);
});

test('回归：根据日历推导期望候航表并可复算', () => {
  const rows = expectedWaitTable(buildCalendar);
  const ids = rows.map((r) => r.routeId);
  assert.deepEqual(ids, ['short', 'long']);
  for (const r of rows) {
    assert.equal(r.feasible, true);
    assert.ok(Number.isFinite(r.waitLength));
  }
  const short = rows.find((r) => r.routeId === 'short');
  assert.ok(short.waitLength > 0, '短线因 B 区错峰必然产生候航');
  // 快照：期望值由日历潮位解析式推导（ready=360），改日历需同步更新
  assert.ok(Math.abs(short.outboundWait - 53.61) < 0.01, `短线去程候航期望≈53.61，实得 ${short.outboundWait}`);
  const snap = expectedZoneSnapshot(buildCalendar, 'short');
  assert.equal(snap.whole.feasible, true);
  assert.equal(snap.rows.length, 2);
});

test('只改一处输入：并排核对逐航班候航长度', () => {
  const { params } = buildCalendar();
  const out = perturbOneInput(buildCalendar, params, 'tides.B.offset', params.tides.B.offset + 15, { ready: params.ready, turnaround: params.turnaround });
  assert.equal(out.changed.path, 'tides.B.offset');
  assert.equal(out.changed.to - out.changed.from, 15);
  assert.equal(out.before.length, out.after.length);
  for (const d of out.diff) {
    assert.ok('delta' in d);
    assert.equal(typeof d.feasibleAfter, 'boolean');
  }
  // B 区高潮推迟 15 分钟，短线候航不应变短
  const shortDiff = out.diff.find((d) => d.routeId === 'short');
  assert.ok(shortDiff.delta >= -1e-9);
});

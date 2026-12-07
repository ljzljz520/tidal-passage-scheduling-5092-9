import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildCalendar } from '../src/core/calendar.js';
import { Fleet } from '../src/core/fleet.js';
import { planRoute, InfeasibleError, diagnose } from '../src/core/planner.js';
import { fmt } from '../src/core/time.js';

test('短线：第一段涨潮即可通行，抵达中央时下一段封闭，需在沙洲候航', () => {
  const { network, ready } = buildCalendar();
  const fleet = new Fleet(network);
  const plan = planRoute(network, fleet, '船甲', network.routes.get('short'), ready);
  const [s1, s2] = plan.schedule;
  assert.equal(s1.leg.id, 'S1');
  assert.equal(s1.wait, 0, '第一段无需等待');
  assert.ok(s2.wait > 0, '第二段封闭，中央沙洲候航');
  assert.ok(s2.enter >= s1.exit, '必须先到中央才能等下一段');
  assert.ok(s2.window.start > s1.exit - 1e-9, '下一段潮窗在抵达之后才开');
});

test('长线：可等潮，北滩为中途只容一船停靠的泊位', () => {
  const { network, ready } = buildCalendar();
  const n = network.waypoints.get('N');
  assert.equal(n.quay, true);
  assert.equal(n.capacity, 1);
  assert.equal(network.waypoints.get('R').safe, false, '外礁不是安全等候点');
  const plan = planRoute(network, new Fleet(network), '船甲', network.routes.get('long'), ready);
  assert.equal(plan.schedule.length, 3);
});

test('离港前取消：泊位立即归还，第二艘船可重新申请', () => {
  const { network, ready } = buildCalendar();
  const fleet = new Fleet(network);
  const plan = planRoute(network, fleet, '船甲', network.routes.get('short'), ready);
  const berthM = plan.berthIds[0]; // 中央沙洲容量 1
  const c = fleet.commitments.get(berthM);
  assert.equal(c.state, 'held');
  fleet.cancel(berthM, ready);
  assert.equal(c.state, 'released');
  // 第二艘船申请同一时段同一泊位，应成功
  const again = fleet.request('船乙', 'M', c.occupyStart, c.occupyEnd, ready);
  assert.ok(again);
});

test('离港后迟到撤销：在途船位子保留，第二艘船不能抢用', () => {
  const { network, ready } = buildCalendar();
  const fleet = new Fleet(network);
  const plan = planRoute(network, fleet, '船甲', network.routes.get('short'), ready);
  const berthM = plan.berthIds[0];
  fleet.markDeparted('船甲', ready);
  // 船已离港，撤销请求迟到
  const c = fleet.cancel(berthM, ready + 5);
  assert.equal(c.state, 'departed', '迟到撤销不释放占用');
  assert.equal(c.lateCancel, ready + 5);
  assert.throws(
    () => fleet.request('船乙', 'M', c.occupyStart + 1, c.occupyEnd - 1, ready),
    (e) => e.code === 'BERTH_FULL',
  );
  // 时钟推进过 occupyEnd 后才真正释放
  fleet.advance(c.occupyEnd);
  assert.equal(c.state, 'released');
  const again = fleet.request('船乙', 'M', c.occupyStart + 1, c.occupyEnd - 1, c.occupyEnd);
  assert.ok(again);
});

test('无可行时刻：潮窗比航程更短时给出可解释原因', () => {
  const cal = buildCalendar();
  const { network } = cal;
  // 极端阈值：任何时刻潮位都达不到 → 永不开放
  const fleet = new Fleet(network);
  const diag = diagnose(network, fleet, '船甲', network.routes.get('short'), cal.ready, { horizon: 1440 });
  // 先验证标准日历可行为对照
  assert.equal(diag.feasible, true);

  const cal2 = buildCalendar({
    ...cal.params,
    thresholds: { ...cal.params.thresholds, A: 99 },
  });
  const fleet2 = new Fleet(cal2.network);
  const diag2 = diagnose(cal2.network, fleet2, '船甲', cal2.network.routes.get('short'), cal2.ready);
  assert.equal(diag2.feasible, false);
  assert.equal(diag2.reason, 'NO_WINDOW_EVER');
  assert.match(diag2.explain, /永远/);
});

test('窗口宽度不足航段：报 NO_FEASIBLE_WINDOW 而不是静默错误', () => {
  const cal = buildCalendar();
  // 把 S1 拉长到超过任何潮窗宽度
  const params = {
    ...cal.params,
    legMinutes: { ...cal.params.legMinutes, short1: 300 },
  };
  const cal2 = buildCalendar(params);
  const diag = diagnose(cal2.network, new Fleet(cal2.network), '船甲', cal2.network.routes.get('short'), cal2.ready, { horizon: 2880 });
  assert.equal(diag.feasible, false);
  assert.ok(['NO_FEASIBLE_WINDOW', 'NO_WINDOW_EVER', 'HORIZON_EXCEEDED'].includes(diag.reason));
});

test('计划消费的每段航程都完全落在有效潮窗内，否则进入候航', () => {
  const { network, ready } = buildCalendar();
  const plan = planRoute(network, new Fleet(network), '船甲', network.routes.get('long'), ready);
  for (const s of plan.schedule) {
    const curve = network.tides.get(s.leg.tideZone);
    assert.ok(curve.level(s.enter) >= s.leg.threshold - 1e-9);
    assert.ok(curve.level(s.exit) >= s.leg.threshold - 1e-9);
    assert.ok(s.enter >= s.window.start - 1e-9 && s.exit <= s.window.end + 1e-9);
  }
});

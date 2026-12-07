import { planRoute, InfeasibleError } from './planner.js';

// 可追溯的通过记录：每一已过水域保留潮窗快照与进出时刻，后续重放/审计可核对。
export function makePassageRecord(leg, enter, exit, curve) {
  return {
    leg: leg.id,
    zone: leg.tideZone,
    from: leg.from,
    to: leg.to,
    enter,
    exit,
    window: curve.windowsBetween(enter, exit, leg.threshold)[0] ?? null,
    levels: { atEnter: curve.level(enter), atExit: curve.level(exit), threshold: leg.threshold },
    status: 'passed',
  };
}

// 从一份计划生成途中存点：saveAt 为存点时刻，存点必须落在某段边界或段内。
export function createSavepoint(network, plan, saveAt) {
  const passed = [];
  let current = null;
  let remainingFrom = 0;

  for (const item of plan.schedule) {
    if (saveAt >= item.exit - 1e-9) {
      const curve = network.tides.get(item.leg.tideZone);
      passed.push(makePassageRecord(item.leg, item.enter, item.exit, curve));
    } else if (saveAt >= item.enter - 1e-9) {
      // 段内存点不允许：渡船横越途中无安全点，必须在候航点/码头存盘
      throw new Error('存点必须位于航段边界（安全等候点或码头），不能落在水域中途');
    }
  }

  const boundaryIndex = plan.schedule.findIndex((item) => saveAt < item.exit - 1e-9);
  if (boundaryIndex > 0) remainingFrom = boundaryIndex;
  else if (boundaryIndex === -1) remainingFrom = plan.schedule.length;

  const waypointId = boundaryIndex > 0 ? plan.schedule[boundaryIndex - 1].leg.to : plan.ready !== undefined ? null : null;
  current = boundaryIndex === -1 ? null : plan.schedule[boundaryIndex].leg.from;

  return {
    routeId: plan.routeId,
    boatId: plan.boatId,
    savedAt: saveAt,
    passed,
    remainingFrom,
    waypointId: current,
  };
}

// 从存点续行：已过水域记录原样保留，余段从续行时刻重新验算。
export function resumeFromSavepoint(network, fleet, savepoint, resumeAt, opts = {}) {
  const route = network.routes.get(savepoint.routeId);
  const allLegs = route.legs(network);
  const remainLegs = allLegs.slice(savepoint.remainingFrom);
  if (remainLegs.length === 0) {
    return { resumed: false, reason: '航程已全部完成', passed: savepoint.passed, schedule: [] };
  }
  const tailRoute = {
    id: `${route.id}:tail@${savepoint.remainingFrom}`,
    name: `${route.name}（余段）`,
    legs: () => remainLegs,
  };
  try {
    const tailPlan = planRoute(network, fleet, savepoint.boatId, tailRoute, resumeAt, opts);
    return {
      resumed: true,
      savepoint,
      passed: savepoint.passed, // 已过水域保持可追溯，不重算
      tailPlan,
      revalidatedAt: resumeAt,
      deviation: tailPlan.departure - (savepoint.savedAt ?? resumeAt),
    };
  } catch (e) {
    if (e instanceof InfeasibleError) {
      return { resumed: false, reason: e.code, detail: e.detail, passed: savepoint.passed };
    }
    throw e;
  }
}

// 重放：按通过记录回放实际靠岸时刻
export function replayPassage(passed) {
  return passed.map((r) => ({
    leg: r.leg,
    from: r.from,
    to: r.to,
    enter: r.enter,
    exit: r.exit,
    actualDockAt: r.exit,
    windowUsed: r.window,
  }));
}

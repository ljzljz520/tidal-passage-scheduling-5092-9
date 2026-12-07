import { fullyInside } from './tide.js';
import { InfeasibleError } from './planner.js';

const EPS = 1e-9;

// 单段局部可行：枚举该航段在视界内所有“整段可落入”的潮窗
export function localLegFeasibility(network, leg, ready, horizon = 2880) {
  const curve = network.tides.get(leg.tideZone);
  const windows = curve.windowsBetween(ready, ready + horizon, leg.threshold);  return windows
    .filter((w) => w.end - w.start >= leg.duration - EPS)
    .map((w) => ({
      leg: leg.id,
      zone: leg.tideZone,
      window: w,
      earliestEnter: Math.max(ready, w.start),
      latestEnter: w.end - leg.duration,
    }));
}

// 整段可行：从 ready 出发逐段衔接（候航只能发生在安全点），返回可走航程与安全等候点。
// 与单段局部可行的差异：局部可行不考虑前段抵达时刻，整段可行要求前后段在同一时间线上衔接。
export function wholeRouteFeasibility(network, route, ready, { horizon = 2880 } = {}) {
  const legs = route.legs(network);
  let t = ready;
  const traversed = [];
  const safeWaits = [];

  for (const leg of legs) {
    const curve = network.tides.get(leg.tideZone);
    const remainingHorizon = ready + horizon - t;
    const local = localLegFeasibility(network, leg, t, remainingHorizon);
    if (local.length === 0) {
      return {
        feasible: false,
        blockedAt: leg.id,
        traversed,
        safeWaits,
        reason: `航段 ${leg.id} 在视界内无足够宽的潮窗（局部即不可行）`,
      };
    }
    let picked = null;
    for (const cand of local) {
      const enter = Math.max(t, cand.earliestEnter);
      if (enter <= cand.latestEnter + EPS) {
        picked = { cand, enter };
        break;
      }
    }
    if (!picked) {
      const wp = network.waypoints.get(leg.to);
      const waitPoint = network.waypoints.get(leg.from);
      return {
        feasible: false,
        blockedAt: leg.id,
        traversed,
        safeWaits,
        reason: `航段 ${leg.id} 局部可行，但前段抵达时刻 ${Math.round(t)} 之后没有可衔接的潮窗`,
        canWaitHere: waitPoint ? waitPoint.safe : false,
        waitPoint: waitPoint?.id,
      };
    }
    const enter = picked.enter;
    const wait = enter - t;
    if (wait > EPS) {
      const wpFrom = network.waypoints.get(leg.from);
      safeWaits.push({
        waypoint: leg.from,
        name: wpFrom?.name ?? leg.from,
        from: t,
        until: enter,
        duration: wait,
        safe: wpFrom?.safe === true,
      });
    }
    const exit = enter + leg.duration;
    traversed.push({
      leg: leg.id,
      zone: leg.tideZone,
      enter,
      exit,
      window: picked.cand.window,
      fullyInside: fullyInside(curve, leg.threshold, enter, exit),
    });
    t = exit;
    if (t > ready + horizon) {
      throw new InfeasibleError('HORIZON_EXCEEDED', { leg: leg.id, t });
    }
  }

  return {
    feasible: true,
    traversed,
    safeWaits,
    departure: traversed[0].enter,
    arrival: traversed[traversed.length - 1].exit,
  };
}

// 汇总每段局部可行与整段结果的差异，供视图与回归用例使用
export function compareLocalVsWhole(network, route, ready, horizon = 2880) {
  const rows = route.legs(network).map((leg) => {
    const local = localLegFeasibility(network, leg, ready, horizon);
    return {
      leg: leg.id,
      zone: leg.tideZone,
      locallyFeasible: local.length > 0,
      localWindowCount: local.length,
      earliestLocalEnter: local[0]?.earliestEnter ?? null,
    };
  });
  const whole = wholeRouteFeasibility(network, route, ready, { horizon });
  return { rows, whole };
}

// 渡船地图：航段（绑定潮区与开放阈值）、航路（有序航段）、候航点与泊位。
export class Waypoint {
  constructor(id, name, { x, y, safe = true, quay = false, capacity = 1 } = {}) {
    this.id = id;
    this.name = name;
    this.x = x;
    this.y = y;
    this.safe = safe;     // 是否可作为安全等候点
    this.quay = quay;     // 是否为靠泊码头
    this.capacity = quay ? capacity : 0;
  }
}

export class Leg {
  constructor({ id, from, to, duration, tideZone, threshold, canWait = false, name }) {
    this.id = id;
    this.from = from;
    this.to = to;
    this.duration = duration;
    this.tideZone = tideZone;
    this.threshold = threshold;
    this.canWait = canWait; // 中途只容一船停靠的等候泊位
    this.name = name || id;
  }
}

export class Route {
  constructor(id, name, legIds) {
    this.id = id;
    this.name = name;
    this.legIds = legIds;
  }

  legs(network) {
    return this.legIds.map((id) => network.legs.get(id));
  }

  reversed(network, idSuffix = 'R') {
    const revLegs = this.legs(network).map((leg) => network.reverseLeg(leg.id));
    return new Route(this.id + idSuffix, this.name + '（返程）', revLegs.map((l) => l.id));
  }
}

export class FerryNetwork {
  constructor() {
    this.waypoints = new Map();
    this.legs = new Map();
    this.routes = new Map();
  }

  addWaypoint(wp) {
    this.waypoints.set(wp.id, wp);
    return wp;
  }

  addLeg(leg) {
    this.legs.set(leg.id, leg);
    return leg;
  }

  addRoute(route) {
    this.routes.set(route.id, route);
    return route;
  }

  // 生成/取用反向航段，复用同一潮区
  reverseLeg(legId) {
    const revId = legId + ':rev';
    if (this.legs.has(revId)) return this.legs.get(revId);
    const leg = this.legs.get(legId);
    const rev = new Leg({
      id: revId,
      from: leg.to,
      to: leg.from,
      duration: leg.duration,
      tideZone: leg.tideZone,
      threshold: leg.threshold,
      canWait: leg.canWait,
      name: leg.name + '反向',
    });
    this.legs.set(revId, rev);
    return rev;
  }

  safeWaitingPoints(route) {
    const points = [];
    for (const leg of route.legs(this)) {
      const wp = this.waypoints.get(leg.to);
      if (wp && wp.safe) points.push(wp);
    }
    return points;
  }
}

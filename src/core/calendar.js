import { TideCurve } from './tide.js';
import { Waypoint, Leg, Route, FerryNetwork } from './network.js';

// 浅滩渡口日历参数（analysis.perturbOneInput 只改其中一处输入）。
export const DEFAULT_PARAMS = {
  tides: {
    // 潮位周期 720 分钟（半日潮），offset 决定高潮时刻
    A: { base: 2.0, amp: 2.0, offset: 420, period: 720 },
    B: { base: 1.5, amp: 2.0, offset: 480, period: 720 },
    C: { base: 2.2, amp: 2.0, offset: 405, period: 720 },
    D: { base: 2.0, amp: 2.0, offset: 435, period: 720 },
  },
  thresholds: {
    // 各浅滩的可通行潮位阈值（米）
    A: 3.0,
    B: 3.4,
    C: 2.8,
    D: 3.0,
  },
  legMinutes: {
    short1: 30,
    short2: 30,
    long1: 25,
    long2: 25,
    long3: 25,
  },
  ready: 330,
  turnaround: 10,
};

// 航路布置：
// 短线 S1（渡口西-中央沙洲-渡口东）：涨潮时第一段先通，到中央时下一段可能封闭。
// 长线 L1（渡口西-北滩候船位-外礁-渡口东）：可等潮，北滩中途只容一船停靠。
export function buildCalendar(params = DEFAULT_PARAMS) {
  const network = new FerryNetwork();
  network.tides = new Map();
  for (const [id, p] of Object.entries(params.tides)) {
    network.tides.set(id, new TideCurve({ id, name: `潮区${id}`, ...p }));
  }

  // 节点：码头容量与安全等候属性
  network.addWaypoint(new Waypoint('W', '渡口西', { x: 60, y: 220, quay: true, capacity: 2 }));
  network.addWaypoint(new Waypoint('M', '中央沙洲', { x: 300, y: 150, quay: true, capacity: 1, safe: true }));
  network.addWaypoint(new Waypoint('E', '渡口东', { x: 560, y: 220, quay: true, capacity: 2 }));
  network.addWaypoint(new Waypoint('N', '北滩候船位', { x: 200, y: 60, quay: true, capacity: 1, safe: true }));
  network.addWaypoint(new Waypoint('R', '外礁', { x: 420, y: 60, quay: false, safe: false }));

  const th = params.thresholds;
  const m = params.legMinutes;

  // 短线两段：不同潮区、错峰，制造“到中央时下一段封闭”
  network.addLeg(new Leg({ id: 'S1', from: 'W', to: 'M', duration: m.short1, tideZone: 'A', threshold: th.A, name: '短线·西→沙洲' }));
  network.addLeg(new Leg({ id: 'S2', from: 'M', to: 'E', duration: m.short2, tideZone: 'B', threshold: th.B, name: '短线·沙洲→东' }));

  // 长线三段：北滩可候航（只容一船），外礁无安全点不可停
  network.addLeg(new Leg({ id: 'L1', from: 'W', to: 'N', duration: m.long1, tideZone: 'C', threshold: th.C, name: '长线·西→北滩' }));
  network.addLeg(new Leg({ id: 'L2', from: 'N', to: 'R', duration: m.long2, tideZone: 'D', threshold: th.D, canWait: false, name: '长线·北滩→外礁' }));
  network.addLeg(new Leg({ id: 'L3', from: 'R', to: 'E', duration: m.long3, tideZone: 'C', threshold: th.C, name: '长线·外礁→东' }));

  network.addRoute(new Route('short', '短线（西-沙洲-东）', ['S1', 'S2']));
  network.addRoute(new Route('long', '长线（西-北滩-外礁-东）', ['L1', 'L2', 'L3']));

  return {
    network,
    params,
    ready: params.ready,
    turnaround: params.turnaround,
  };
}

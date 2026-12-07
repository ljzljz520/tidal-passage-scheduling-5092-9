import { buildCalendar, DEFAULT_PARAMS } from '../src/core/calendar.js';
import { Fleet } from '../src/core/fleet.js';
import { planRoute, planRoundTrip, diagnose } from '../src/core/planner.js';
import { compareLocalVsWhole, wholeRouteFeasibility } from '../src/core/zones.js';
import { createSavepoint, resumeFromSavepoint, replayPassage, makePassageRecord } from '../src/core/resume.js';
import { WorldClock } from '../src/core/worldclock.js';
import { Replay } from '../src/core/replay.js';
import { FerryObjective } from '../src/core/game.js';
import { expectedWaitTable, perturbOneInput } from '../src/core/analysis.js';
import { fmt, fmtDur, clockLabel } from '../src/core/time.js';
import { initDarkroomUI } from './postcardUI.js';

const clone = (v) => (typeof structuredClone === 'function'
  ? structuredClone(v)
  : JSON.parse(JSON.stringify(v)));

const cal = buildCalendar();
const { network } = cal;
const fleet = new Fleet(network);
const clock = new WorldClock(network, fleet, { start: DEFAULT_PARAMS.ready, step: 15 });
const replay = new Replay(clock);
const objective = new FerryObjective({ targetRoundTrips: 3, start: DEFAULT_PARAMS.ready });
const savepoints = new Map();
let activeTab = 'command';
let lastPlan = null;

const $ = (id) => document.getElementById(id);
const logBox = $('logBox');

function log(msg, cls = 'info') {
  const line = document.createElement('div');
  line.className = `ev-${cls}`;
  line.textContent = `[${fmt(clock.now)}] ${msg}`;
  logBox.appendChild(line);
  logBox.scrollTop = logBox.scrollHeight;
}

// ---------- 地图 ----------
function drawMap() {
  const cv = $('mapCanvas');
  const ctx = cv.getContext('2d');
  ctx.clearRect(0, 0, cv.width, cv.height);
  // 海面
  ctx.fillStyle = '#0e2a47';
  ctx.fillRect(0, 0, cv.width, cv.height);

  // 航段
  for (const leg of network.legs.values()) {
    if (leg.id.endsWith(':rev')) continue;
    const a = network.waypoints.get(leg.from);
    const b = network.waypoints.get(leg.to);
    const open = network.tides.get(leg.tideZone).level(clock.now) >= leg.threshold;
    ctx.strokeStyle = open ? '#46c46e' : '#e8a33d';
    ctx.lineWidth = 3;
    ctx.setLineDash(open ? [] : [7, 6]);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
    ctx.setLineDash([]);
    const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
    ctx.fillStyle = open ? '#9fe6b5' : '#f0c987';
    ctx.font = '11px sans-serif';
    ctx.fillText(`${leg.name}·潮区${leg.tideZone}`, mx - 34, my - 7);
  }

  // 节点
  for (const wp of network.waypoints.values()) {
    ctx.beginPath();
    ctx.arc(wp.x, wp.y, wp.quay ? 11 : 7, 0, Math.PI * 2);
    ctx.fillStyle = wp.quay ? '#d9c49a' : '#7fa6c8';
    ctx.fill();
    ctx.strokeStyle = '#0a2138';
    ctx.stroke();
    ctx.fillStyle = '#0a2138';
    ctx.font = 'bold 11px sans-serif';
    ctx.textAlign = 'center';
    if (wp.quay) ctx.fillText(String(wp.capacity), wp.x, wp.y + 4);
    ctx.fillStyle = '#e8f1f8';
    ctx.fillText(wp.name, wp.x, wp.y + 24);
    // 在泊船只
    const active = fleet.activeAt(wp.id, clock.now);
    if (active.length) {
      ctx.fillStyle = '#8fd3ff';
      ctx.font = '10px sans-serif';
      ctx.fillText(active.map((c) => c.boatId).join(','), wp.x, wp.y - 15);
    }
    ctx.textAlign = 'start';
  }

  // 在途船位置（按当前时钟在计划段上插值）
  for (const f of clock.flights.values()) {
    const pos = boatPosition(f, clock.now);
    if (!pos) continue;
    ctx.beginPath();
    ctx.arc(pos.x, pos.y, 6, 0, Math.PI * 2);
    ctx.fillStyle = f.boatId === '船甲' ? '#ffd166' : '#ef8354';
    ctx.fill();
    ctx.strokeStyle = '#fff';
    ctx.stroke();
    ctx.fillStyle = '#fff';
    ctx.font = '10px sans-serif';
    ctx.fillText(f.boatId, pos.x + 9, pos.y + 3);
  }
}

function boatPosition(flight, now) {
  for (const s of flight.plan.schedule) {
    if (now >= s.enter - 1e-9 && now <= s.exit + 1e-9) {
      const a = network.waypoints.get(s.leg.from);
      const b = network.waypoints.get(s.leg.to);
      const k = (now - s.enter) / (s.exit - s.enter);
      return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k };
    }
  }
  return null;
}

// ---------- 潮位图 ----------
function drawTides() {
  const cv = $('tideCanvas');
  const ctx = cv.getContext('2d');
  const W = cv.width, H = cv.height;
  ctx.clearRect(0, 0, W, H);
  const lo = clock.now - 360, hi = clock.now + 720;
  const x = (t) => ((t - lo) / (hi - lo)) * W;
  const levels = [...network.tides.values()].map((c) => {
    const th = DEFAULT_PARAMS.thresholds[c.id];
    return { max: c.base + c.amp, min: c.base - c.amp, th, c };
  });
  const yMin = Math.min(...levels.map((l) => l.min)) - 0.3;
  const yMax = Math.max(...levels.map((l) => l.max)) + 0.3;
  const y = (v) => H - ((v - yMin) / (yMax - yMin)) * (H - 24) - 4;
  const colors = { A: '#8fd3ff', B: '#ffd166', C: '#9fe6b5', D: '#ef8354' };

  for (const { c, th } of levels) {
    // 开放区间底色
    for (const w of c.windowsBetween(lo, hi, th)) {
      ctx.fillStyle = 'rgba(70,196,110,.12)';
      ctx.fillRect(x(w.start), 0, x(w.end) - x(w.start), H);
    }
    ctx.strokeStyle = colors[c.id];
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    for (let t = lo; t <= hi; t += 5) {
      const px = x(t), py = y(c.level(t));
      t === lo ? ctx.moveTo(px, py) : ctx.lineTo(px, py);
    }
    ctx.stroke();
    // 阈值线
    ctx.strokeStyle = colors[c.id] + '88';
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(0, y(th));
    ctx.lineTo(W, y(th));
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = colors[c.id];
    ctx.font = '10px sans-serif';
    ctx.fillText(`${c.id} 阈值${th}`, 6, y(th) - 3);
  }
  // 当前时刻竖线
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(x(clock.now), 0);
  ctx.lineTo(x(clock.now), H);
  ctx.stroke();
  ctx.fillStyle = '#fff';
  ctx.font = '10px sans-serif';
  ctx.fillText(fmt(clock.now), x(clock.now) + 4, 12);
  // 时刻刻度
  ctx.fillStyle = '#93b4cf';
  for (let t = Math.ceil(lo / 60) * 60; t <= hi; t += 120) {
    ctx.fillText(fmt(t % 1440), x(t) + 2, H - 6);
  }
}

// ---------- 表格 ----------
function renderWaitTable() {
  const tb = $('waitTable').querySelector('tbody');
  tb.innerHTML = '';
  for (const row of clock.waitTable()) {
    const tr = document.createElement('tr');
    const statePill = row.state === 'docked'
      ? '<span class="pill ok">靠岸</span>'
      : '<span class="pill wait">在途/候航</span>';
    tr.innerHTML = `<td>${row.flightId}</td><td>${row.boatId}</td><td>${routeName(row.routeId)}</td>
      <td>${statePill}</td><td class="num">${Math.round(row.waitLength)}</td>
      <td class="num">${row.actualDockAt === null ? '—' : fmt(row.actualDockAt)}</td>`;
    tb.appendChild(tr);
  }
}

function renderZoneTable() {
  const tb = $('zoneTable').querySelector('tbody');
  tb.innerHTML = '';
  for (const routeId of ['short', 'long']) {
    const cmp = compareLocalVsWhole(network, network.routes.get(routeId), clock.now, 1440);
    const wholeById = new Map(cmp.whole.traversed.map((t) => [t.leg, t]));
    for (const r of cmp.rows) {
      const w = wholeById.get(r.leg);
      const tr = document.createElement('tr');
      tr.innerHTML = `<td>${r.leg}</td><td>${r.zone}</td>
        <td>${r.locallyFeasible ? '<span class="pill ok">可行</span>' : '<span class="pill bad">不可行</span>'}
          <div class="small">${r.localWindowCount} 窗</div></td>
        <td>${w ? `<span class="pill ok">${fmt(w.enter)}→${fmt(w.exit)}</span>` : '<span class="pill bad">无法衔接</span>'}</td>`;
      tb.appendChild(tr);
    }
  }
}

function renderGoal() {
  const board = objective.scoreBoard();
  $('goalProgress').textContent = `${board.progress.done}/${board.progress.target}`;
  $('goalScore').textContent = board.total;
  $('goalSummary').textContent = board.summary;
}

function renderBerthSelect() {
  const sel = $('berthSelect');
  const held = [...fleet.commitments.values()].filter((c) => c.state !== 'released');
  sel.innerHTML = held.length
    ? held.map((c) => `<option value="${c.id}">${c.id} · ${c.boatId} · ${waypointName(c.waypointId)} (${c.state})</option>`).join('')
    : '<option value="">（无有效承诺）</option>';
  $('cancelHint').textContent = '';
}

function renderSaveSelect() {
  const sel = $('saveFlightSelect');
  const flights = [...clock.flights.values()];
  sel.innerHTML = flights.length
    ? flights.map((f) => `<option value="${f.id}">${f.id} · ${f.boatId} · ${routeName(f.routeId)}</option>`).join('')
    : '<option value="">（无航班）</option>';
}

function routeName(id) {
  return network.routes.get(id)?.name ?? id;
}
function waypointName(id) {
  return network.waypoints.get(id)?.name ?? id;
}

// ---------- 指挥 ----------
function refreshAll() {
  $('clockLabel').textContent = `${clockLabel(clock.now)}（世界钟）`;
  $('clockSlider').value = clock.now % 1440;
  drawMap();
  drawTides();
  renderWaitTable();
  renderZoneTable();
  renderGoal();
  renderBerthSelect();
  renderSaveSelect();
}

function showPlan(routeId) {
  const route = network.routes.get(routeId);
  const d = diagnose(network, new Fleet(network), '预览', route, clock.now, { horizon: 2880 });
  const box = $('planBox');
  if (!d.feasible) {
    box.innerHTML = `<span class="pill bad">无可行时刻</span> <span class="small">${d.explain}</span>`;
    lastPlan = null;
    return;
  }
  lastPlan = d.plan;
  const rows = d.plan.schedule.map((s) => `<tr>
      <td>${s.leg.name}</td><td>${s.leg.tideZone}</td>
      <td class="num">${fmt(s.enter)}</td><td class="num">${fmt(s.exit)}</td>
      <td class="num">${Math.round(s.wait)}</td>
      <td>${s.wait > 0 ? '<span class="pill wait">候航</span>' : '<span class="pill ok">直航</span>'}</td>
    </tr>`).join('');
  box.innerHTML = `<table><thead><tr><th>航段</th><th>潮区</th><th class="num">进入</th><th class="num">离开</th><th class="num">等候</th><th></th></tr></thead>
    <tbody>${rows}</tbody></table>
    <div class="small" style="margin-top:5px">总候航 ${Math.round(d.plan.totalWait)} 分钟 · 抵达 ${fmt(d.plan.arrival)}</div>`;
}

function launch() {
  const boatId = $('boatSelect').value;
  const route = network.routes.get($('routeSelect').value);
  // 离港前用真实舰队（含既有泊位承诺）再验一次，避免预览与实际占用不一致
  const live = diagnose(network, fleet, boatId, route, clock.now, { horizon: 2880 });
  if (!live.feasible) {
    log(`离港被拒：${live.explain}`, 'bad');
    return;
  }
  let flight;
  try {
    flight = clock.launch(`F${clock.flights.size + 1}`, boatId, route, { horizon: 2880 });
  } catch (e) {
    log(`离港失败：${e.message}`, 'bad');
    return;
  }
  objective.recordAttempt(flight.id, clock.waitTable());
  log(`${boatId} 离港走「${route.name}」，计划总候航 ${Math.round(flight.plan.totalWait)} 分钟`, 'ok');
  // 靠岸推进目标：在时钟抵达时由定时检查完成
  const dockAt = flight.plan.arrival;
  const check = setInterval(() => {
    if (clock.now >= dockAt && flight.state === 'docked') {
      objective.recordDocking(flight.id, clock.waitLength(flight.id), dockAt);
      log(`${boatId} 实际靠岸 ${fmt(dockAt)}，局内目标进度 +1`, 'ok');
      refreshAll();
      clearInterval(check);
    }
  }, 300);
  refreshAll();
}

function cancelBerth() {
  const id = $('berthSelect').value;
  if (!id) return;
  const c0 = fleet.commitments.get(id);
  const c = clock.cancelBerth(
    [...clock.flights.values()].find((f) => f.boatId === c0.boatId)?.id ?? '',
    id,
  );
  if (c.state === 'released') {
    log(`泊位 ${id}（${waypointName(c.waypointId)}）离港前撤销，立即归还`, 'ok');
  } else {
    log(`泊位 ${id} 的撤销在离港后才收到：占用保留至 ${fmt(c.occupyEnd)}，第二艘船不得抢用`, 'wait');
  }
  $('cancelHint').textContent = `当前状态：${c.state === 'released' ? '已归还' : '在途占用中'}`;
  refreshAll();
}

// ---------- 存点续行 ----------
function saveAtBoundary() {
  const fid = $('saveFlightSelect').value;
  const f = clock.flights.get(fid);
  if (!f) return;
  // 找当前时钟之前最近的航段边界
  const boundary = f.plan.schedule.map((s) => s.exit).filter((t) => t <= clock.now + 1e-9).pop();
  if (boundary === undefined) {
    $('resumeBox').innerHTML = '<span class="pill bad">当前还未完成任何航段，无边界可存</span>';
    return;
  }
  const sp = createSavepoint(network, f.plan, boundary);
  savepoints.set(fid, sp);
  $('resumeBox').innerHTML = `<span class="pill ok">已存点</span> 存于 ${fmt(boundary)}，
    已过水域 ${sp.passed.length} 段：${sp.passed.map((p) => p.leg).join('、')}（含潮窗快照，可追溯）`;
  log(`${fid} 在 ${fmt(boundary)} 建立途中存点`, 'info');
}

function resumeTail() {
  const fid = $('saveFlightSelect').value;
  const sp = savepoints.get(fid);
  if (!sp) {
    $('resumeBox').innerHTML = '<span class="pill bad">请先建立存点</span>';
    return;
  }
  const out = resumeFromSavepoint(network, new Fleet(network), sp, clock.now, { horizon: 2880 });
  if (!out.resumed) {
    $('resumeBox').innerHTML = `<span class="pill bad">续行失败：${out.reason}</span>
      <div class="small">已过水域记录仍保留 ${out.passed.length} 段</div>`;
    log(`${fid} 余段验算失败：${out.reason}`, 'bad');
    return;
  }
  const replayRows = replayPassage(out.passed).map((r) =>
    `${r.leg} 实际靠岸 ${fmt(r.actualDockAt)}`).join('；');
  $('resumeBox').innerHTML = `<span class="pill ok">续行成功</span>
    <div>已过水域（不重算）：${replayRows}</div>
    <div>余段 ${out.tailPlan.schedule.length} 段重新验算，新候航 ${Math.round(out.tailPlan.totalWait)} 分钟，
      抵达 ${fmt(out.tailPlan.arrival)}</div>`;
  log(`${fid} 从存点续行，余段重新验算通过`, 'ok');
}

// ---------- 单输入扰动 ----------
function runPerturb() {
  const path = $('perturbPath').value;
  const base = clone(DEFAULT_PARAMS);
  const cur = getPath(base, path);
  const delta = path.startsWith('tides') ? 15 : (path.startsWith('threshold') ? 0.1 : 10);
  const out = perturbOneInput(buildCalendar, base, path, cur + delta,
    { ready: base.ready, turnaround: base.turnaround });
  $('perturbBox').innerHTML = `
    <div class="box"><div class="small">改动前（${path}=${round(out.changed.from)}）</div>
      ${out.before.map((r) => `<div>${r.routeId}：${r.feasible ? `候航 ${Math.round(r.waitLength)} 分` : r.reason}</div>`).join('')}</div>
    <div class="box"><div class="small">改动后（${path}=${round(out.changed.to)}）</div>
      ${out.after.map((r, i) => {
        const d = out.diff[i];
        const cls = d.delta > 0 ? 'delta-up' : d.delta < 0 ? 'delta-down' : '';
        return `<div>${r.routeId}：${r.feasible ? `候航 ${Math.round(r.waitLength)} 分` : r.reason}
          <span class="${cls}">（Δ ${fmtDelta(d.delta)}）</span></div>`;
      }).join('')}</div>`;
  log(`单输入扰动 ${path}: ${round(out.changed.from)} → ${round(out.changed.to)}`, 'info');
}
function round(v) { return Math.round(v * 100) / 100; }
function fmtDelta(d) { return Number.isNaN(d) ? '—' : (d > 0 ? `+${Math.round(d)}` : `${Math.round(d)}`); }
function getPath(obj, p) { return p.split('.').reduce((o, k) => o[k], obj); }

// ---------- 事件绑定 ----------
function bind() {
  const routeSel = $('routeSelect');
  routeSel.innerHTML = [...network.routes.values()].map((r) => `<option value="${r.id}">${r.name}</option>`).join('');
  routeSel.addEventListener('change', () => showPlan(routeSel.value));
  showPlan(routeSel.value);

  $('back15').addEventListener('click', () => { clock.tick(-15); refreshAll(); });
  $('fwd15').addEventListener('click', () => { clock.tick(15); refreshAll(); });
  $('fwd60').addEventListener('click', () => { clock.tick(60); refreshAll(); });
  $('resetClock').addEventListener('click', () => { clock.setClock(DEFAULT_PARAMS.ready); refreshAll(); });
  $('clockSlider').addEventListener('input', (e) => { clock.setClock(Number(e.target.value)); refreshAll(); });
  $('launchBtn').addEventListener('click', launch);
  $('cancelBerthBtn').addEventListener('click', cancelBerth);
  $('saveBtn').addEventListener('click', saveAtBoundary);
  $('resumeBtn').addEventListener('click', resumeTail);
  $('perturbBtn').addEventListener('click', runPerturb);

  document.querySelectorAll('.tabs button').forEach((btn) => {
    btn.addEventListener('click', () => {
      activeTab = btn.dataset.tab;
      document.querySelectorAll('.tabs button').forEach((b) => b.classList.toggle('active', b === btn));
      for (const t of ['command', 'resume', 'perturb', 'darkroom']) {
        $(`tab-${t}`).classList.toggle('hidden', t !== activeTab);
      }
      if (activeTab === 'darkroom' && darkroomUI) darkroomUI.refresh();
    });
  });
}

const darkroomUI = initDarkroomUI($);

bind();
refreshAll();
log('浅滩渡口日历已打开：世界钟、地图与两条航路就绪', 'ok');

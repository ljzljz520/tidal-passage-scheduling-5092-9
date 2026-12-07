// 泊位承诺：离港前取消立即归还；离港后才收到的撤销保留占用直到在途船实际离泊，
// 第二艘船不得抢用在途船的位子。
export class BerthCommitment {
  constructor(id, boatId, waypointId, occupyStart, occupyEnd) {
    this.id = id;
    this.boatId = boatId;
    this.waypointId = waypointId;
    this.occupyStart = occupyStart;
    this.occupyEnd = occupyEnd;
    this.state = 'held'; // held(已承诺未离港) | departed(在途占用) | released(已归还)
    this.lateCancel = null; // 离港后收到撤销的时刻
  }

  occupiesAt(t) {
    if (this.state === 'released') return false;
    return t >= this.occupyStart - 1e-9 && t < this.occupyEnd - 1e-9;
  }

  overlaps(s, e) {
    return this.occupyStart < e - 1e-9 && this.occupyEnd > s + 1e-9;
  }
}

export class Fleet {
  constructor(network) {
    this.network = network;
    this.commitments = new Map();
    this.departedBoats = new Set();
    this._seq = 0;
    this.log = [];
  }

  _record(ev) {
    this.log.push({ ...ev });
  }

  freeAt(waypointId, s, e, ignoreId = null) {
    const wp = this.network.waypoints.get(waypointId);
    if (!wp || !wp.quay) return { ok: true };
    const used = [...this.commitments.values()].filter(
      (c) => c.state !== 'released' && c.waypointId === waypointId &&
        c.id !== ignoreId && c.overlaps(s, e),
    ).length;
    return { ok: used < wp.capacity, used, capacity: wp.capacity };
  }

  // 申请泊位承诺（规划消费的就是这份承诺）
  request(boatId, waypointId, occupyStart, occupyEnd, now) {
    const check = this.freeAt(waypointId, occupyStart, occupyEnd);
    if (!check.ok) {
      const err = new Error(`泊位 ${this.network.waypoints.get(waypointId).name} 在该时段已满`);
      err.code = 'BERTH_FULL';
      throw err;
    }
    const id = `B${++this._seq}`;
    const c = new BerthCommitment(id, boatId, waypointId, occupyStart, occupyEnd);
    this.commitments.set(id, c);
    this._record({ t: now, type: 'berth-request', id, boatId, waypointId, occupyStart, occupyEnd });
    return id;
  }

  commitmentsOf(boatId) {
    return [...this.commitments.values()].filter((c) => c.boatId === boatId);
  }

  markDeparted(boatId, now) {
    this.departedBoats.add(boatId);
    for (const c of this.commitmentsOf(boatId)) {
      if (c.state === 'held') {
        c.state = 'departed';
        this._record({ t: now, type: 'depart', boatId, commitment: c.id });
      }
    }
  }

  isDeparted(boatId) {
    return this.departedBoats.has(boatId);
  }

  // 撤销：离港前 → 立即归还；离港后 → 记录迟到撤销，占用保留到 occupyEnd
  cancel(commitmentId, now) {
    const c = this.commitments.get(commitmentId);
    if (!c) throw new Error('未知泊位承诺');
    if (c.state === 'released') return c;
    if (!this.isDeparted(c.boatId)) {
      c.state = 'released';
      this._record({ t: now, type: 'cancel-refund', id: commitmentId, boatId: c.boatId });
    } else {
      c.lateCancel = now;
      this._record({ t: now, type: 'cancel-late', id: commitmentId, boatId: c.boatId, occupyEnd: c.occupyEnd });
    }
    return c;
  }

  // 世界时钟推进时调用：占用结束的承诺自动归还（迟到撤销的在途船离泊后才真正释放）
  advance(now) {
    for (const c of this.commitments.values()) {
      if (c.state !== 'released' && now >= c.occupyEnd - 1e-9) {
        c.state = 'released';
        this._record({ t: now, type: 'berth-release', id: c.id, boatId: c.boatId, lateCancel: c.lateCancel });
      }
    }
  }

  activeAt(waypointId, t) {
    return [...this.commitments.values()].filter(
      (c) => c.waypointId === waypointId && c.occupiesAt(t),
    );
  }
}

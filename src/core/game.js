// 浅滩渡口局内目标：在一个潮日（1440 分钟）内完成指定来回航班数。
// 进度只能通过真实的潮汐通行操作（离港/靠岸）改变；得分按逐航班候航长度解释。
export class FerryObjective {
  constructor({ targetRoundTrips = 3, dayLength = 1440, start = 360 } = {}) {
    this.target = targetRoundTrips;
    this.dayLength = dayLength;
    this.start = start;
    this.completed = [];
    this.attempts = [];
    this.term = null;
  }

  recordAttempt(flightId, waitTable) {
    const row = waitTable.find((w) => w.flightId === flightId);
    this.attempts.push({ flightId, waitLength: row ? row.waitLength : 0, at: row?.launchedAt });
  }

  recordDocking(flightId, waitLength, dockAt) {
    this.completed.push({ flightId, waitLength, dockAt });
    if (this.completed.length >= this.target) this.term = 'goal-reached';
    if (dockAt > this.start + this.dayLength && !this.term) this.term = 'day-over';
  }

  get progress() {
    return { done: this.completed.length, target: this.target, finished: this.term !== null, term: this.term };
  }

  // 基础运费 100 分；每候航 1 分钟扣 2 分；准点（零候航）奖励 30 分
  scoreFlight(waitLength) {
    const base = 100;
    const penalty = waitLength * 2;
    const bonus = waitLength === 0 ? 30 : 0;
    return Math.max(0, base - penalty + bonus);
  }

  scoreBoard() {
    const rows = this.completed.map((c) => ({
      flightId: c.flightId,
      waitLength: c.waitLength,
      score: this.scoreFlight(c.waitLength),
      explanation: c.waitLength === 0
        ? '候航 0 分钟：准点航班，获得准点奖励'
        : `候航 ${Math.round(c.waitLength)} 分钟，扣分 ${Math.round(c.waitLength) * 2}`,
    }));
    const total = rows.reduce((s, r) => s + r.score, 0);
    return {
      rows,
      total,
      progress: this.progress,
      summary: `已完成 ${this.progress.done}/${this.progress.target} 个来回，总分 ${total}（候航越短分越高）`,
    };
  }
}

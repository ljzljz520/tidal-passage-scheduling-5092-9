// 老码头的明信片暗房：一场可复演的暗房交互戏。
// 物理规则：
//   叠晒 = 干/湿两张底片有孔位置的交集透光，第一张纸得到留言；
//   退潮换纸 = 抽走第一张纸时把干底片的第一层画面一起带走，台上只剩湿底片；
//   再晒 = 只剩湿底片，湿片独有的倒印落款落到第二张纸，翻纸（水平镜像）后才正读；
//   末张未感光纸可二选一：辨出倒印寄件名，或给迟到的回信保留版面。
// 当场揭晓这场展更看重“隐去真名”还是“补齐回信”，并以从黑房实际取出的可读落款验收。
import { buildKit, getMaterial, REFERENCE_SAMPLE } from './postcardMaterials.js';
import { mirrorCells, matchesGlyph } from './postcardFont.js';

export const STAGES = {
  READY: 'ready',                 // 黑房备料，未曝光
  STACKED: 'stacked',             // 干/湿底片已叠在第一张纸上
  EXPOSED_MESSAGE: 'exposed-message', // 第一张纸晒出留言
  TIDE_SWAPPED: 'tide-swapped',   // 退潮换纸：干底片与第一层画面被带走
  EXPOSED_SIGNATURE: 'exposed-signature', // 第二张纸晒出倒印落款
  RESOLVED: 'resolved',           // 末张纸已用，展已揭晓
};

const EPS_RULES = [
  '叠晒：两张底片有孔位置交叠处才透光',
  '退潮换纸：第一张纸带走干底片的第一层画面，台上只剩湿底片',
  '再晒：湿片独有的倒印落款落纸，翻纸后正读',
  '末张未感光纸：辨名 或 留版，二选一',
];

function intersect(a, b) {
  const out = new Set();
  for (const id of a) if (b.has(id)) out.add(id);
  return out;
}

export class PostcardDarkroom {
  constructor(materialId, { hintsEnabled = true } = {}) {
    this.events = [];
    this.materialLedger = []; // 交付者回看：每场用过哪份材料
    this.hintsEnabled = hintsEnabled;
    this.loadMaterial(materialId);
  }

  loadMaterial(materialId) {
    const material = getMaterial(materialId);
    this.kit = buildKit(materialId);
    this.stage = STAGES.READY;
    this.paper1 = { id: 'paper-1', label: '第一张纸', exposedCells: new Set(), takenByTide: false };
    this.paper2 = { id: 'paper-2', label: '退潮后的新纸', exposedCells: new Set() };
    this.blankSheet = {
      id: 'blank-sheet',
      label: this.kit.blankReplyLabel,
      state: 'unused', // unused | name-read | reply-kept
      exposedCells: new Set(),
    };
    this.dryPresent = true;
    this.reveal = null;
    this.runId = (this.runId ?? 0) + 1;
    this.materialLedger.push({
      runId: this.runId,
      materialId: material.id,
      materialName: material.name,
      loadedAtStage: STAGES.READY,
    });
    this._event('material-loaded', { materialId: material.id, materialName: material.name });
    return this.snapshot();
  }

  // 换素材：仅在未曝光（或复演重置后）允许，避免半程换片污染孔位运算
  switchMaterial(materialId) {
    if (this.stage !== STAGES.READY) {
      throw new Error('暗房已开工，换素材请先复演重置回备料状态');
    }
    return this.loadMaterial(materialId);
  }

  setHints(enabled) {
    this.hintsEnabled = Boolean(enabled);
    this._event('hints-toggled', { hintsEnabled: this.hintsEnabled });
    return this.hintsEnabled;
  }

  // 工序 1：叠底片（干+湿压在第一张纸上）
  stackNegatives() {
    this._requireStage([STAGES.READY], '叠底片');
    this.stage = STAGES.STACKED;
    this._event('stacked', { dry: this.kit.dry.label, wet: this.kit.wet.label });
    return this.snapshot();
  }

  // 工序 2：晒第一张——两底片孔位交集透光，得到留言
  exposeMessage() {
    this._requireStage([STAGES.STACKED], '晒留言');
    const cells = intersect(this.kit.dry.holes, this.kit.wet.holes);
    this.paper1.exposedCells = new Set(cells);
    this.stage = STAGES.EXPOSED_MESSAGE;
    this._event('message-exposed', { litCells: cells.size, message: this.kit.message.join('') });
    return this.snapshot();
  }

  // 工序 3：退潮换纸——第一张纸与干底片的第一层画面一起被带走
  swapPaperAtLowTide() {
    this._requireStage([STAGES.EXPOSED_MESSAGE], '退潮换纸');
    this.paper1.takenByTide = true;
    this.dryPresent = false;
    this.stage = STAGES.TIDE_SWAPPED;
    this._event('tide-swap', {
      takenPaper: this.paper1.id,
      carriedLayer: '干底片第一层画面（留言）',
      remaining: '湿底片与第二张纸',
    });
    return this.snapshot();
  }

  // 工序 4：再晒——台上只剩湿底片，湿片独有孔位（倒印落款）落到第二张纸
  exposeSignature() {
    this._requireStage([STAGES.TIDE_SWAPPED], '晒倒印落款');
    if (this.dryPresent) throw new Error('干底片尚未被退潮带走，不能单独晒湿片');
    const cells = new Set(this.kit.wetOnlyHoles);
    this.paper2.exposedCells = new Set(cells);
    this.stage = STAGES.EXPOSED_SIGNATURE;
    this._event('signature-exposed', { litCells: cells.size, note: '纸上为倒印，需翻纸正读' });
    return this.snapshot();
  }

  // 工序 5（分支）：末张未感光纸二选一
  useBlankSheet(choice) {
    this._requireStage([STAGES.EXPOSED_SIGNATURE], '使用末张未感光纸');
    if (choice === 'read-name') {
      // 用未感光纸再压一次湿片并翻纸：镜像孔位正读为寄件名
      const lit = mirrorCells(this.kit.wetOnlyHoles, this.kit.width);
      this.blankSheet.exposedCells = new Set(lit);
      this.blankSheet.state = 'name-read';
      this._event('blank-read-name', { signature: this.readSignature() });
    } else if (choice === 'keep-reply') {
      // 不曝光：给迟到的回信保留整版空白
      this.blankSheet.state = 'reply-kept';
      this._event('blank-keep-reply', { reservedFor: '迟到的回信' });
    } else {
      throw new Error(`未知末张纸用途：${choice}（read-name | keep-reply）`);
    }
    this._resolve();
    return this.snapshot();
  }

  // 当场揭晓：展更看重隐去真名，还是补齐回信
  _resolve() {
    const nameHidden = this.blankSheet.state !== 'name-read';
    const replyKept = this.blankSheet.state === 'reply-kept';
    const verdict = nameHidden
      ? { id: 'hide-name', title: '隐去真名', text: '末张纸未用于辨名，寄件真名随潮退场，这场展更看重隐去真名。' }
      : { id: 'complete-reply', title: '补齐回信', text: '末张纸用来辨出倒印寄件名，落款可读、回信有着落，这场展更看重补齐回信。' };
    this.stage = STAGES.RESOLVED;
    this.reveal = {
      verdict,
      nameHidden,
      replyKept,
      signatureReadable: this.readSignature() !== null,
      signature: this.readSignature(),
      referenceUntouched: this.referenceSample().exposed === false,
      materialId: this.kit.materialId,
      materialName: this.kit.materialName,
    };
    this._event('revealed', { verdict: verdict.id, signature: this.reveal.signature });
  }

  // 从黑房实际取出的可读落款：第二张纸翻纸（水平镜像）后按素材摆位逐字认
  readSignature() {
    if (!this.paper2.exposedCells.size && !this.blankSheet.exposedCells.size) return null;
    // 第二张纸上是倒印：翻纸 = 水平镜像
    const flipped = mirrorCells(this.paper2.exposedCells, this.kit.width);
    const chars = [];
    for (const p of this.kit.senderReadPlacements) {
      if (!matchesGlyph(flipped, p.ch, p.x, p.y, this.kit.width)) return null;
      chars.push(p.ch);
    }
    const name = chars.join('');
    return name === this.kit.senderName ? name : null;
  }

  // 参照样片：始终未感光、不参与权衡
  referenceSample() {
    return { ...REFERENCE_SAMPLE };
  }

  // 复演：揭晓后允许用同一素材重开一场；参照样片与材料台账保留
  replay(materialId = this.kit.materialId) {
    if (this.stage !== STAGES.RESOLVED) {
      throw new Error('只有揭晓后的场次可以复演');
    }
    const ledgerBefore = this.materialLedger.length;
    const snap = this.loadMaterial(materialId);
    // loadMaterial 已记账；标注这是复演场
    this.materialLedger[this.materialLedger.length - 1].replayOf = this.runId - 1;
    this._event('replayed', { materialId, ledgerBefore });
    return snap;
  }

  // 交付者回看：这场暗房用过哪份材料
  materialsUsed() {
    return this.materialLedger.map((r) => ({ ...r }));
  }

  hints() {
    if (!this.hintsEnabled) return { enabled: false, rules: [], next: null };
    const next = {
      [STAGES.READY]: '把干、湿两张底片叠到第一张纸上。',
      [STAGES.STACKED]: '两孔交叠处才透光，晒出第一张留言。',
      [STAGES.EXPOSED_MESSAGE]: '退潮时换新纸，干底片的第一层画面会被一起带走。',
      [STAGES.TIDE_SWAPPED]: '台上只剩湿底片，再晒会得到倒印落款。',
      [STAGES.EXPOSED_SIGNATURE]: '末张未感光纸：辨出寄件名，或留给迟到的回信。',
      [STAGES.RESOLVED]: '本场已揭晓，可复演重开。',
    }[this.stage];
    return { enabled: true, rules: [...EPS_RULES], next };
  }

  // 当前台上各层的可读视图（供 GUI 与测试核对）
  view() {
    const width = this.kit.width;
    return {
      stage: this.stage,
      width,
      height: this.kit.height,
      dryPresent: this.dryPresent,
      dryHoles: new Set(this.kit.dry.holes),
      wetHoles: new Set(this.kit.wet.holes),
      // 叠晒时的透光点（交集）
      stackedLit: this.stage === STAGES.READY || this.stage === STAGES.STACKED
        ? intersect(this.kit.dry.holes, this.kit.wet.holes)
        : new Set(),
      paper1: { ...this.paper1, exposedCells: new Set(this.paper1.exposedCells) },
      paper2: { ...this.paper2, exposedCells: new Set(this.paper2.exposedCells) },
      blankSheet: { ...this.blankSheet, exposedCells: new Set(this.blankSheet.exposedCells) },
      signature: this.readSignature(),
      reveal: this.reveal,
      hints: this.hints(),
      reference: this.referenceSample(),
    };
  }

  snapshot() {
    return {
      runId: this.runId,
      stage: this.stage,
      materialId: this.kit.materialId,
      materialName: this.kit.materialName,
      dryPresent: this.dryPresent,
      blankState: this.blankSheet.state,
      paper1Taken: this.paper1.takenByTide,
      signature: this.readSignature(),
      reveal: this.reveal,
    };
  }

  _requireStage(allowed, action) {
    if (!allowed.includes(this.stage)) {
      throw new Error(`当前阶段 ${this.stage} 不能「${action}」（允许阶段：${allowed.join(' / ')}）`);
    }
  }

  _event(type, detail = {}) {
    this.events.push({ runId: this.runId, type, ...detail });
  }
}

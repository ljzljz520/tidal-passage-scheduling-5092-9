import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PostcardDarkroom, STAGES } from '../src/core/postcardDarkroom.js';
import { buildKit, getMaterial, REFERENCE_SAMPLE, MATERIALS } from '../src/core/postcardMaterials.js';
import { mirrorCells, glyphCells, renderCells, matchesGlyph } from '../src/core/postcardFont.js';

function playThrough(materialId = 'salt-spray', blankChoice = 'read-name', opts = {}) {
  const d = new PostcardDarkroom(materialId, opts);
  d.stackNegatives();
  d.exposeMessage();
  d.swapPaperAtLowTide();
  d.exposeSignature();
  d.useBlankSheet(blankChoice);
  return d;
}

test('字形基础：镜像再镜像回到原孔位，镜像为水平左右对调', () => {
  const cells = glyphCells('潮', 2, 1, 30);
  const twice = mirrorCells(mirrorCells(cells, 30), 30);
  assert.deepEqual([...twice].sort(), [...cells].sort());
  // 最左列孔位镜像后落到最右列
  const left = [...cells].filter((id) => id % 30 === 2);
  for (const id of left) {
    const m = [...mirrorCells(new Set([id]), 30)][0];
    assert.equal(m % 30, 30 - 1 - 2);
  }
});

test('素材：干底片孔位是共有留言，湿底片=共有留言+独有倒印落款', () => {
  const kit = buildKit('salt-spray');
  for (const id of kit.sharedHoles) {
    assert.ok(kit.dry.holes.has(id), '干底片含共有孔位');
    assert.ok(kit.wet.holes.has(id), '湿底片含共有孔位');
  }
  for (const id of kit.wetOnlyHoles) {
    assert.ok(!kit.dry.holes.has(id), '倒印落款为湿片独有，干片无孔');
    assert.ok(kit.wet.holes.has(id));
  }
  // 两层不相交，保证退潮后留言与落款干净分离
  assert.equal(intersectSize(kit.sharedHoles, kit.wetOnlyHoles), 0);
});

test('叠晒：第一张纸只在两底片交叠孔位感光，晒出留言层', () => {
  const d = new PostcardDarkroom('salt-spray');
  d.stackNegatives();
  d.exposeMessage();
  const kit = buildKit('salt-spray');
  const expectLit = new Set([...kit.dry.holes].filter((id) => kit.wet.holes.has(id)));
  assert.equal(d.paper1.exposedCells.size, expectLit.size);
  assert.deepEqual([...d.paper1.exposedCells].sort(), [...expectLit].sort());
  assert.equal(d.stage, STAGES.EXPOSED_MESSAGE);
  // 湿片独有落款不在第一张纸上
  for (const id of kit.wetOnlyHoles) assert.ok(!d.paper1.exposedCells.has(id));
});

test('退潮换纸：第一张纸带走干底片第一层画面，台上只剩湿底片', () => {
  const d = new PostcardDarkroom('salt-spray');
  d.stackNegatives();
  d.exposeMessage();
  const carried = new Set(d.paper1.exposedCells);
  d.swapPaperAtLowTide();
  assert.equal(d.paper1.takenByTide, true);
  assert.equal(d.dryPresent, false);
  assert.equal(d.stage, STAGES.TIDE_SWAPPED);
  // 被带走的留言画面仍完整记录在第一张纸上，但已离开台面
  assert.equal(d.paper1.exposedCells.size, carried.size);
  const swapEvent = d.events.find((e) => e.type === 'tide-swap');
  assert.match(swapEvent.carriedLayer, /干底片/);
});

test('黑房验收：第二张纸翻纸后读出可读落款，且等于素材寄件真名', () => {
  const d = new PostcardDarkroom('salt-spray');
  d.stackNegatives();
  d.exposeMessage();
  d.swapPaperAtLowTide();
  // 未翻纸前纸上是倒印，直接按正读摆位认不出
  d.exposeSignature();
  const kit = buildKit('salt-spray');
  const raw = d.paper2.exposedCells;
  const canReadBeforeFlip = kit.senderReadPlacements.some((p) => matchesGlyph(raw, p.ch, p.x, p.y, kit.width));
  assert.equal(canReadBeforeFlip, false, '倒印状态不能直接正读');
  // 翻纸（水平镜像）后落款可读
  assert.equal(d.readSignature(), '阿屿');
});

test('末张纸辨名分支：揭晓为补齐回信，落款可读', () => {
  const d = playThrough('salt-spray', 'read-name');
  assert.equal(d.stage, STAGES.RESOLVED);
  assert.equal(d.blankSheet.state, 'name-read');
  assert.equal(d.reveal.verdict.id, 'complete-reply');
  assert.equal(d.reveal.nameHidden, false);
  assert.equal(d.reveal.replyKept, false);
  assert.equal(d.reveal.signature, '阿屿');
  assert.equal(d.reveal.signatureReadable, true);
  // 末张纸上翻纸后的正读落款能逐字认出
  for (const p of d.kit.senderReadPlacements) {
    assert.ok(matchesGlyph(d.blankSheet.exposedCells, p.ch, p.x, p.y, d.kit.width));
  }
});

test('末张纸留版分支：揭晓为隐去真名，回信版面保留且未曝光', () => {
  const d = playThrough('salt-spray', 'keep-reply');
  assert.equal(d.blankSheet.state, 'reply-kept');
  assert.equal(d.blankSheet.exposedCells.size, 0, '留版的末张纸保持未感光');
  assert.equal(d.reveal.verdict.id, 'hide-name');
  assert.equal(d.reveal.nameHidden, true);
  assert.equal(d.reveal.replyKept, true);
  // 第二张纸的倒印落款仍在黑房里，可翻纸验收，但真名未对观众揭晓
  assert.equal(d.readSignature(), '阿屿');
});

test('参照样片：全程未感光、不参与权衡，揭晓后依旧原样', () => {
  const d = playThrough('salt-spray', 'read-name');
  const ref = d.referenceSample();
  assert.equal(ref.id, REFERENCE_SAMPLE.id);
  assert.equal(ref.exposed, false);
  assert.equal(d.reveal.referenceUntouched, true);
});

test('可换素材：灯塔底片套走同一工序，读出不同寄件真名与留言', () => {
  const kit = buildKit('lighthouse');
  assert.deepEqual(kit.message, ['灯', '塔', '未', '眠']);
  assert.equal(kit.senderName, '晚舟');
  const d = playThrough('lighthouse', 'read-name');
  assert.equal(d.readSignature(), '晚舟');
  assert.equal(d.reveal.materialId, 'lighthouse');
  assert.equal(d.reveal.signature, '晚舟');
});

test('换素材：未曝光可换，半程换片被拒，复演后可再换', () => {
  const d = new PostcardDarkroom('salt-spray');
  d.switchMaterial('lighthouse');
  assert.equal(d.kit.materialId, 'lighthouse');
  d.stackNegatives();
  assert.throws(() => d.switchMaterial('salt-spray'), /暗房已开工/);
  d.exposeMessage();
  d.swapPaperAtLowTide();
  d.exposeSignature();
  d.useBlankSheet('keep-reply');
  const d2 = d.replay('salt-spray');
  assert.equal(d2.stage, STAGES.READY);
  assert.equal(d2.materialId, 'salt-spray');
});

test('复演：揭晓后允许重开，材料台账保留每场记录，参照样片不动', () => {
  const d = playThrough('salt-spray', 'read-name');
  const before = d.events.length;
  const snap = d.replay();
  assert.equal(snap.stage, STAGES.READY);
  assert.equal(d.paper1.exposedCells.size, 0, '复演后第一张纸清空');
  assert.equal(d.blankSheet.state, 'unused');
  assert.equal(d.readSignature(), null);
  assert.ok(d.events.length > before);
  const used = d.materialsUsed();
  assert.ok(used.length >= 2);
  assert.equal(used[0].materialId, 'salt-spray');
  assert.equal(used.at(-1).replayOf, used.at(-1).runId - 1);
  assert.equal(d.referenceSample().exposed, false);
});

test('工序顺序受状态机约束：未叠片不能晒、未退潮不能单晒湿片', () => {
  const d = new PostcardDarkroom('salt-spray');
  assert.throws(() => d.exposeMessage(), /不能/);
  d.stackNegatives();
  d.exposeMessage();
  assert.throws(() => d.exposeSignature(), /不能/);
  d.swapPaperAtLowTide();
  assert.throws(() => d.useBlankSheet('read-name'), /不能/);
});

test('辅助提示：可在潮汐通行里关闭，关闭后世界钟场景取不到任何提示文案', () => {
  const d = new PostcardDarkroom('salt-spray', { hintsEnabled: false });
  const h = d.hints();
  assert.equal(h.enabled, false);
  assert.equal(h.rules.length, 0);
  assert.equal(h.next, null);
  d.setHints(true);
  assert.equal(d.hints().enabled, true);
  assert.ok(d.hints().next.includes('底片'));
  d.setHints(false);
  // 走完整个工序，提示始终关闭，不影响暗房物理结果
  d.stackNegatives();
  d.exposeMessage();
  d.swapPaperAtLowTide();
  d.exposeSignature();
  d.useBlankSheet('read-name');
  assert.equal(d.hints().enabled, false);
  assert.equal(d.readSignature(), '阿屿');
});

test('两套素材的寄件名翻纸后都能被准确读回（端到端验收）', () => {
  for (const id of MATERIALS.keys()) {
    const d = playThrough(id, 'read-name');
    const material = getMaterial(id);
    assert.equal(d.readSignature(), material.senderName);
    assert.equal(d.reveal.signature, material.senderName);
  }
});

test('点阵渲染：留言字形在共有孔位中可被逐字认出', () => {
  const kit = buildKit('salt-spray');
  const material = getMaterial('salt-spray');
  for (const p of material.messagePlacements) {
    assert.ok(matchesGlyph(kit.sharedHoles, p.ch, p.x, p.y, kit.width), `留言字形 ${p.ch} 可认`);
  }
  // 点阵文本非空且包含有孔行
  const txt = renderCells(kit.sharedHoles, kit.width, kit.height);
  assert.ok(txt.includes('#'));
});

function intersectSize(a, b) {
  let n = 0;
  for (const id of a) if (b.has(id)) n++;
  return n;
}

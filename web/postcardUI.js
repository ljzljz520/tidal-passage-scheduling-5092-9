// 老码头明信片暗房的世界钟场景界面：把领域引擎的孔位集合画成黑房台面，
// 工序按钮驱动状态机；辅助提示可关闭，关闭后界面不出现任何提示文案。
import { PostcardDarkroom, STAGES } from '../src/core/postcardDarkroom.js';
import { cellXY, mirrorCells } from '../src/core/postcardFont.js';

const STAGE_LABEL = {
  [STAGES.READY]: '备料（未曝光）',
  [STAGES.STACKED]: '干湿底片已叠',
  [STAGES.EXPOSED_MESSAGE]: '第一张已晒出留言',
  [STAGES.TIDE_SWAPPED]: '退潮换纸，干片被带走',
  [STAGES.EXPOSED_SIGNATURE]: '第二张晒出倒印落款',
  [STAGES.RESOLVED]: '本场已揭晓',
};

export function initDarkroomUI($) {
  let darkroom = new PostcardDarkroom('salt-spray', { hintsEnabled: $('drHints').checked });
  let paperFlipped = false; // 信纸正反翻转：仅视图层水平镜像，不改动领域孔位

  function drawTable() {
    const cv = $('drCanvas');
    const ctx = cv.getContext('2d');
    const view = darkroom.view();
    const W = cv.width, H = cv.height;
    const cell = Math.min((W - 24) / view.width, (H - 24) / view.height);
    const ox = (W - cell * view.width) / 2;
    const oy = (H - cell * view.height) / 2;
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = '#0a1828';
    ctx.fillRect(0, 0, W, H);

    // 翻纸 = 整张台面水平镜像（倒印⇄正读）
    const orient = (set) => (paperFlipped ? mirrorCells(set, view.width) : set);
    const plot = (set, color) => {
      ctx.fillStyle = color;
      for (const id of orient(set)) {
        const { x, y } = cellXY(id, view.width);
        ctx.fillRect(ox + x * cell + 0.5, oy + y * cell + 0.5, cell - 1, cell - 1);
      }
    };

    // 台面纸张底
    ctx.fillStyle = '#12283d';
    ctx.fillRect(ox - 4, oy - 4, cell * view.width + 8, cell * view.height + 8);

    // 干底片（退潮后已被带走，不画）
    if (view.dryPresent) plot(view.dryHoles, 'rgba(143,211,255,.55)');
    // 湿底片
    plot(view.wetHoles, 'rgba(255,209,102,.45)');
    // 湿片独有的倒印落款强调
    plot(darkroom.kit.wetOnlyHoles, 'rgba(224,93,93,.85)');
    // 当前纸张的实际感光点
    const lit = view.stage === STAGES.EXPOSED_SIGNATURE || view.stage === STAGES.RESOLVED
      ? view.paper2.exposedCells
      : view.paper1.takenByTide ? new Set() : view.paper1.exposedCells;
    plot(lit, 'rgba(70,196,110,.95)');

    // 阶段水印
    ctx.fillStyle = 'rgba(232,241,248,.85)';
    ctx.font = '12px sans-serif';
    ctx.fillText(`阶段：${STAGE_LABEL[view.stage]}（信纸${paperFlipped ? '正面·正读' : '反面·倒印'}）`, 10, 16);
    if (!view.dryPresent) {
      ctx.fillStyle = 'rgba(232,163,61,.9)';
      ctx.fillText('干底片与第一层画面已随退潮离场', 10, H - 8);
    }
  }

  function paperCard(title, paper, { flipped = false, note = '' } = {}) {
    const cells = flipped ? mirrorCells(paper.exposedCells, darkroom.kit.width) : paper.exposedCells;
    const count = cells.size;
    const state = paper.takenByTide ? '已被退潮带走' : paper.state === 'name-read' ? '已辨名（翻纸正读）'
      : paper.state === 'reply-kept' ? '留白保留给回信' : count ? `已感光 ${count} 孔位` : '未感光';
    return `<div class="dr-paper ${paper.takenByTide ? 'gone' : ''}">
      <h3>${title}</h3>
      <div class="tag">${state}${note ? ` · ${note}` : ''}</div>
    </div>`;
  }

  function renderPapers() {
    const box = $('drPapers');
    box.innerHTML = [
      paperCard('第一张纸（留言层）', darkroom.paper1),
      paperCard('第二张纸（落款层）', darkroom.paper2, { note: '纸上倒印，翻纸正读' }),
      paperCard('末张未感光纸', darkroom.blankSheet, {
        flipped: darkroom.blankSheet.state === 'name-read',
      }),
    ].join('');
  }

  function renderReveal() {
    const el = $('drReveal');
    const r = darkroom.reveal;
    if (!r) { el.classList.add('hidden'); return; }
    el.classList.remove('hidden');
    el.innerHTML = `
      <h3>当场揭晓 · 这场展更看重「${r.verdict.title}」</h3>
      <div class="small" style="margin-bottom:6px">${r.verdict.text}</div>
      <div>黑房实际取出、翻纸后可读落款：<span class="sig">${r.signature ?? '（未辨名）'}</span></div>
      <div class="small" style="margin-top:5px">
        真名隐去：${r.nameHidden ? '是' : '否'} ｜ 回信版面补齐：${r.replyKept ? '是' : '否'} ｜
        参照样片未参与权衡：${r.referenceUntouched ? '是' : '否'}
      </div>`;
  }

  function renderReference() {
    const ref = darkroom.referenceSample();
    $('drReference').innerHTML = `参照（不参与权衡）：${ref.name} —— ${ref.note} 状态：${ref.exposed ? '已感光' : '未感光，原样陈列'}`;
  }

  function renderLedger() {
    const used = darkroom.materialsUsed();
    $('drLedger').innerHTML = `交付者回看 · 材料台账（${used.length} 场）：` +
      used.map((u, i) => `${i + 1}. ${u.materialName}${u.replayOf ? '（复演）' : ''}`).join(' ｜ ');
  }

  function renderHint() {
    const h = darkroom.hints();
    $('drHint').textContent = h.enabled ? `辅助提示：${h.next}` : '';
  }

  function syncButtons() {
    const s = darkroom.stage;
    $('drStack').disabled = s !== STAGES.READY;
    $('drExposeMsg').disabled = s !== STAGES.STACKED;
    $('drTideSwap').disabled = s !== STAGES.EXPOSED_MESSAGE;
    $('drExposeSig').disabled = s !== STAGES.TIDE_SWAPPED;
    const canBlank = s === STAGES.EXPOSED_SIGNATURE;
    $('drReadName').disabled = !canBlank;
    $('drKeepReply').disabled = !canBlank;
    $('drReplay').disabled = s !== STAGES.RESOLVED;
    $('drMaterial').disabled = s !== STAGES.READY;
  }

  function refresh() {
    drawTable();
    renderPapers();
    renderReveal();
    renderReference();
    renderLedger();
    renderHint();
    syncButtons();
  }

  function guard(fn) {
    try { fn(); refresh(); } catch (e) { window.alert(e.message); }
  }

  $('drHints').addEventListener('change', () => {
    darkroom.setHints($('drHints').checked);
    refresh();
  });
  $('drStack').addEventListener('click', () => guard(() => darkroom.stackNegatives()));
  $('drExposeMsg').addEventListener('click', () => guard(() => darkroom.exposeMessage()));
  $('drTideSwap').addEventListener('click', () => guard(() => darkroom.swapPaperAtLowTide()));
  $('drExposeSig').addEventListener('click', () => guard(() => darkroom.exposeSignature()));
  $('drReadName').addEventListener('click', () => guard(() => darkroom.useBlankSheet('read-name')));
  $('drKeepReply').addEventListener('click', () => guard(() => darkroom.useBlankSheet('keep-reply')));
  $('drFlip').addEventListener('click', () => { paperFlipped = !paperFlipped; refresh(); });
  $('drReplay').addEventListener('click', () => {
    guard(() => {
      const id = $('drMaterial').value;
      darkroom.replay(id);
      paperFlipped = false;
      // 复演后若选了另一素材，loadMaterial 已生效；保持下拉与现场一致
      $('drMaterial').value = darkroom.kit.materialId;
    });
  });
  $('drMaterial').addEventListener('change', () => {
    guard(() => { darkroom.switchMaterial($('drMaterial').value); paperFlipped = false; });
  });

  refresh();
  return { get darkroom() { return darkroom; }, refresh };
}

// 老码头明信片暗房的素材库：每套素材含干/湿两张有孔底片与一张未感光纸。
// 底片孔位分两层：
//   共有孔位（干/湿都有）→ 叠晒时两孔交叠才透光，在第一张纸上晒出留言；
//   湿片独有孔位（倒印落款）→ 退潮换纸后只剩湿片，第二张纸/末张纸晒出翻纸才正读的寄件名。
// 换素材只换摆位表与名称，暗房工序与判读规则不变。参照样片是展柜陈列，不参与任何权衡。
import { placementsToCells } from './postcardFont.js';

export const SHEET_W = 30;
export const SHEET_H = 20;

function assembleKit(material) {
  const width = material.gridWidth;
  const shared = placementsToCells(material.messagePlacements, width);
  const wetOnly = placementsToCells(material.wetOnlyPlacements, width);
  const dry = {
    id: 'dry',
    label: material.dryLabel,
    holes: new Set(shared), // 干底片只有共有留言孔位
  };
  const wet = {
    id: 'wet',
    label: material.wetLabel,
    holes: new Set([...shared, ...wetOnly]), // 湿底片 = 共有留言 + 独有倒印落款
  };
  return {
    materialId: material.id,
    materialName: material.name,
    width: material.gridWidth,
    height: material.gridHeight,
    dry,
    wet,
    sharedHoles: shared,
    wetOnlyHoles: wetOnly,
    message: [...material.message],
    senderName: material.senderName,
    blankReplyLabel: material.blankReplyLabel,
    blankOptions: [
      { id: 'read-name', label: '借未感光纸辨出倒印的寄件名' },
      { id: 'keep-reply', label: '给迟到的回信保留版面' },
    ],
    // 落款的“正读位置”：翻纸（水平镜像）后字形应落到这些摆位上
    senderReadPlacements: material.senderReadPlacements,
  };
}

// 素材一：盐雾底片套。
const SALT_SPRAY = {
  id: 'salt-spray',
  name: '盐雾底片套',
  gridWidth: SHEET_W,
  gridHeight: SHEET_H,
  dryLabel: '干底片·盐雾（上半句）',
  wetLabel: '湿底片·潮痕（下半句与倒印落款）',
  // 共有留言：潮 水 有 信（干、湿片在这些位置都有孔）
  messagePlacements: [
    { ch: '潮', x: 2, y: 1 },
    { ch: '水', x: 10, y: 1 },
    { ch: '有', x: 18, y: 1 },
    { ch: '信', x: 22, y: 1 },
  ],
  message: ['潮', '水', '有', '信'],
  // 湿片独有：倒印寄件名「阿屿」，独占下一行避免与留言孔位相交。
  // 接触晒印同方向落纸，湿片上打“镜像字形”；翻纸（整体水平镜像）后正读位置在 x=2 / x=10、y=10。
  wetOnlyPlacements: [
    { ch: '阿', x: 2, y: 10, mirrored: true },
    { ch: '屿', x: 10, y: 10, mirrored: true },
  ],
  senderReadPlacements: [
    { ch: '阿', x: 2, y: 10 },
    { ch: '屿', x: 10, y: 10 },
  ],
  senderName: '阿屿',
  blankReplyLabel: '未感光纸·盐雾（末张，留白）',
};

// 素材二：灯塔底片套。另一套可换素材，留言与寄件人不同，证明工序与素材解耦。
const LIGHTHOUSE = {
  id: 'lighthouse',
  name: '灯塔底片套',
  gridWidth: SHEET_W,
  gridHeight: SHEET_H,
  dryLabel: '干底片·灯影（上半句）',
  wetLabel: '湿底片·夜潮（下半句与倒印落款）',
  // 共有留言：灯 塔 未 眠
  messagePlacements: [
    { ch: '灯', x: 2, y: 1 },
    { ch: '塔', x: 10, y: 1 },
    { ch: '未', x: 18, y: 1 },
    { ch: '眠', x: 22, y: 1 },
  ],
  message: ['灯', '塔', '未', '眠'],
  // 湿片独有：倒印寄件名「晚舟」，独占下一行；湿片打镜像字形，翻纸后正读。
  wetOnlyPlacements: [
    { ch: '晚', x: 2, y: 10, mirrored: true },
    { ch: '舟', x: 10, y: 10, mirrored: true },
  ],
  senderReadPlacements: [
    { ch: '晚', x: 2, y: 10 },
    { ch: '舟', x: 10, y: 10 },
  ],
  senderName: '晚舟',
  blankReplyLabel: '未感光纸·灯塔（末张，留白）',
};

export const MATERIALS = new Map([SALT_SPRAY, LIGHTHOUSE].map((m) => [m.id, m]));

export function getMaterial(id) {
  const m = MATERIALS.get(id);
  if (!m) throw new Error(`未知暗房素材：${id}`);
  return m;
}

export function buildKit(materialId) {
  return assembleKit(getMaterial(materialId));
}

// 参照样片：展柜里“未参与权衡”的老明信片，整场保持未感光、原样可读，只作对照。
export const REFERENCE_SAMPLE = {
  id: 'reference-sample',
  name: '老码头样片·一九三七（展柜参照）',
  note: '展柜陈列的未感光样片，不进暗房、不参与隐名/回信权衡，每场前后保持原样。',
  exposed: false,
  signature: '老码头邮务展柜',
};

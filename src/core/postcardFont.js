// 明信片暗房字形：底片有孔处记 '#'，无孔处记空格；每张底片按同一网格（row-major 编号）描述。
// 领域层只做集合运算，字形只负责“字形 ↔ 有孔单元集合”的相互翻译，换素材即换一份字形摆位表。
export const GLYPH_W = 6;
export const GLYPH_H = 8;

// 6×8 点阵：'#' 为有孔（透光），空格为无孔。手工绘制的老码头铅字风格。
export const GLYPHS = {
  潮: [
    '###  #',
    '#  # #',
    '###  #',
    '#    #',
    '######',
    '# # # ',
    '# # # ',
    '  # # ',
  ],
  水: [
    ' #  # ',
    '## ## ',
    ' #### ',
    '  ##  ',
    ' #### ',
    '##  ##',
    '#    #',
    '      ',
  ],
  有: [
    '  ##  ',
    ' #### ',
    '##  ##',
    '######',
    '##  ##',
    '##  ##',
    '##  ##',
    '      ',
  ],
  信: [
    '#  #  ',
    '## #  ',
    '# ##  ',
    '#  #  ',
    '#  ###',
    '#  # #',
    '#  ###',
    '      ',
  ],
  阿: [
    '# #   ',
    '###   ',
    '# #   ',
    '# ####',
    '# #  #',
    '# #  #',
    '# ####',
    '      ',
  ],
  屿: [
    '#   # ',
    '##  # ',
    '# # ##',
    '#  # #',
    '#  # #',
    '#  ###',
    '#    #',
    '      ',
  ],
  灯: [
    ' #  ##',
    '## # #',
    ' # ###',
    '   # #',
    '   ###',
    '   # #',
    '   #  ',
    '      ',
  ],
  塔: [
    '  ##  ',
    ' #### ',
    '##  ##',
    '  ##  ',
    '  ##  ',
    '######',
    '##  ##',
    '      ',
  ],
  未: [
    '  ##  ',
    '  ##  ',
    '######',
    '  ##  ',
    ' #### ',
    '##  ##',
    '#    #',
    '      ',
  ],
  眠: [
    '#   ##',
    '## # #',
    '# # ##',
    '#  # #',
    '#  ###',
    '#  # #',
    '#  ###',
    '      ',
  ],
  晚: [
    '#   ##',
    '## # #',
    '# #  #',
    '#  ###',
    '#  # #',
    '#  ###',
    '#  # #',
    '      ',
  ],
  舟: [
    ' # ## ',
    '##### ',
    ' # #  ',
    '##### ',
    ' # # #',
    ' # ###',
    '  #  #',
    '      ',
  ],
  // 回信版面：留框，框内不打孔（保留给迟到的回信）
  frame: [
    '######',
    '#    #',
    '#    #',
    '#    #',
    '#    #',
    '#    #',
    '#    #',
    '######',
  ],
};

export function cellId(x, y, width) {
  return y * width + x;
}

export function cellXY(id, width) {
  return { x: id % width, y: Math.floor(id / width) };
}

// 一处摆位：把字形放到网格 (ox, oy)，返回被打孔的单元编号集合
export function glyphCells(ch, ox, oy, width) {
  const rows = GLYPHS[ch];
  if (!rows) throw new Error(`未知字形：${ch}`);
  const out = new Set();
  rows.forEach((row, y) => {
    for (let x = 0; x < GLYPH_W; x++) {
      if (row[x] === '#') out.add(cellId(ox + x, oy + y, width));
    }
  });
  return out;
}

// 镜像摆位：字形图案本身左右翻转后再打孔。
// 接触晒印同方向落纸，翻纸（整体水平镜像）后图案与位置一并还原为正读字形。
export function mirroredGlyphCells(ch, ox, oy, width) {
  return mirrorCells(glyphCells(ch, ox, oy, width), width);
}

// 摆位表（[{ch, x, y, mirrored?}]）合并成一张底片的有孔集合
export function placementsToCells(placements, width) {
  const out = new Set();
  for (const p of placements) {
    const cells = p.mirrored
      ? mirroredGlyphCells(p.ch, p.x, p.y, width)
      : glyphCells(p.ch, p.x, p.y, width);
    for (const id of cells) out.add(id);
  }
  return out;
}

// 水平镜像（翻纸/倒印）：同一行内左右对调
export function mirrorCells(cells, width) {
  const out = new Set();
  for (const id of cells) {
    const { x, y } = cellXY(id, width);
    out.add(cellId(width - 1 - x, y, width));
  }
  return out;
}

// 把单元集合渲染回等宽点阵文本，主要供测试与黑房读数核对
export function renderCells(cells, width, height) {
  const rows = [];
  for (let y = 0; y < height; y++) {
    let line = '';
    for (let x = 0; x < width; x++) {
      line += cells.has(cellId(x, y, width)) ? '#' : ' ';
    }
    rows.push(line.replace(/\s+$/g, ''));
  }
  return rows.join('\n');
}

// 在一份有孔集合里识别某字形是否出现在指定摆位（用于把翻纸后的点阵读回落款文字）
export function matchesGlyph(cells, ch, ox, oy, width) {
  const want = glyphCells(ch, ox, oy, width);
  if (want.size === 0) return false;
  for (const id of want) if (!cells.has(id)) return false;
  return true;
}

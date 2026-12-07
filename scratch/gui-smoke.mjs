// GUI 冒烟：用 jsdom 装载单页应用，模拟世界钟场景里的暗房交互。
// jsdom 无 canvas 实现，getContext 返回桩对象，保证渲染路径不炸、交互与状态可验。
import { JSDOM } from 'jsdom';
import { readFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const html = await readFile(join(root, '浅滩渡口日历.html'), 'utf8');

const dom = new JSDOM(html, { url: 'http://localhost/', contentType: 'text/html', pretendToBeVisual: true });
const { window } = dom;

// canvas 桩：jsdom 不实现 2d context
window.HTMLCanvasElement.prototype.getContext = function () {
  return new Proxy({}, { get: () => (...args) => undefined, set: () => true });
};
window.alert = (m) => { throw new Error(`意外弹窗：${m}`); };

const $ = (id) => window.document.getElementById(id);
const uiURL = pathToFileURL(join(root, 'web/postcardUI.js')).href;
const { initDarkroomUI } = await import(uiURL);
const darkroomUI = initDarkroomUI($);

let pass = 0;
const ok = (cond, name) => { if (!cond) throw new Error(`断言失败：${name}`); pass++; console.log('  ✓', name); };

ok($('tab-darkroom').classList.contains('hidden'), '暗房标签默认隐藏，原指挥台入口不变');
ok($('drStack').disabled === false, '备料时叠片按钮可用');
ok($('drExposeMsg').disabled === true, '未叠片时晒留言按钮禁用');
ok($('drHint').textContent.includes('底片'), '默认开启辅助提示');

$('drStack').click();
$('drExposeMsg').click();
ok(darkroomUI.darkroom.paper1.exposedCells.size > 0, '第一张纸感光出留言孔位');
$('drTideSwap').click();
ok(darkroomUI.darkroom.dryPresent === false, '退潮后干底片离场');
ok($('drCanvas') !== null, '台面 canvas 存在（桩渲染不报错）');
$('drExposeSig').click();
ok(darkroomUI.darkroom.readSignature() === '阿屿', '黑房内可算出翻纸落款 阿屿');
// 信纸正反翻转：纯视图开关，不改变领域孔位
const beforeFlip = darkroomUI.darkroom.paper2.exposedCells.size;
$('drFlip').click();
$('drFlip').click();
ok(darkroomUI.darkroom.paper2.exposedCells.size === beforeFlip, '翻转纸面不改写任何感光孔位');
$('drReadName').click();
ok(!$('drReveal').classList.contains('hidden'), '揭晓面板出现');
ok($('drReveal').textContent.includes('补齐回信'), '辨名分支揭晓为补齐回信');
ok($('drReveal').textContent.includes('阿屿'), '揭晓显示可读落款 阿屿');
ok($('drReference').textContent.includes('未感光'), '参照样片保持未感光、不参与权衡');
ok($('drReplay').disabled === false, '揭晓后复演按钮可用');

$('drReplay').click();
ok(darkroomUI.darkroom.stage === 'ready', '复演回到备料');
$('drMaterial').value = 'lighthouse';
$('drMaterial').dispatchEvent(new window.Event('change'));
ok(darkroomUI.darkroom.kit.materialId === 'lighthouse', '可换为灯塔底片套');
$('drStack').click(); $('drExposeMsg').click(); $('drTideSwap').click(); $('drExposeSig').click();
$('drKeepReply').click();
ok($('drReveal').textContent.includes('隐去真名'), '留版分支揭晓为隐去真名');
ok(darkroomUI.darkroom.blankSheet.exposedCells.size === 0, '留版末张纸未感光');
ok(darkroomUI.darkroom.readSignature() === '晚舟', '灯塔套落款为 晚舟');

$('drReplay').click();
$('drHints').checked = false;
$('drHints').dispatchEvent(new window.Event('change'));
ok($('drHint').textContent === '', '关闭辅助提示后提示区为空');
ok(darkroomUI.darkroom.hints().enabled === false, '引擎层提示同步关闭');
$('drStack').click(); $('drExposeMsg').click(); $('drTideSwap').click(); $('drExposeSig').click(); $('drReadName').click();
ok($('drHint').textContent === '', '全程无提示文案');
ok(darkroomUI.darkroom.readSignature() === '晚舟', '关提示不影响暗房物理结果');

const ledger = darkroomUI.darkroom.materialsUsed();
ok(ledger.length === 4 && ledger[0].materialId === 'salt-spray', `材料台账记录四场（实得 ${ledger.length}）`);
ok(ledger.filter((u) => u.replayOf).length === 2, '其中两场标注为复演，换料场不标复演');
ok($('drLedger').textContent.includes('盐雾底片套') && $('drLedger').textContent.includes('灯塔底片套'), '交付者可回看用过的素材');

console.log(`\nGUI 冒烟通过：${pass} 项断言`);

// The preview's picking on a dimension figure (src/wasm/dim-pick.ts), in a page of its own: hovering shows the point in
// the picture's pixels, a drag posts dimDraw (with a dashed line while it lasts), a click posts dimPick, and neither
// reaches the page's own click handler.   node e2e/dim-pick-check.mjs   (CHROME=/path/to/chrome to use another browser)
import { chromium } from 'playwright';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DIM_PICK_SCRIPT } from '../calcpad-web/src/wasm/dim-pick.ts';

const fails = [];
const check = (ok, what) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) fails.push(what); };
// The figure as the sheet compiler writes it (800 x 400 picture shown 640 px wide), on line 7 of the sheet.
const fig = '<div class="ck-dimfig" data-source-line="7" style="position:relative;display:inline-block;width:640px;aspect-ratio:800 / 400;line-height:0">'
    + '<img src="data:image/gif;base64,R0lGODlhAQABAIAAAP///wAAACwAAAAAAQABAAACAkQBADs=" style="display:block;width:100%;height:100%">'
    + '<svg viewBox="0 0 800 400" preserveAspectRatio="none" style="position:absolute;left:0;top:0;width:100%;height:100%"></svg></div>';
const frame = `<!doctype html><body style="margin:20px">${fig}<script>window.clicks=0;document.addEventListener('click',function(){window.clicks++});`
    + `document.addEventListener('DOMContentLoaded', function() { var FRAME_ID = 'g1';\n${DIM_PICK_SCRIPT}\n});</script></body>`;
const dir = mkdtempSync(join(tmpdir(), 'dim-pick-'));
writeFileSync(join(dir, 'frame.html'), frame);
writeFileSync(join(dir, 'index.html'), '<!doctype html><body style="margin:0"><iframe id="f" src="frame.html" style="width:960px;height:600px;border:0"></iframe>'
    + '<script>window.got=[];addEventListener("message",e=>got.push(e.data));</script></body>');

const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
const page = await browser.newPage({ viewport: { width: 1000, height: 620 } });
await page.goto('file://' + join(dir, 'index.html'));
const f = page.frameLocator('#f');
await f.locator('.ck-dim-tip').waitFor({ state: 'attached', timeout: 5000 });
const box = await f.locator('.ck-dimfig').boundingBox();
const P = (x, y) => [box.x + x * box.width / 800, box.y + y * box.height / 400];
await page.mouse.move(...P(100, 300));
check((await f.locator('.ck-dim-tip').textContent()).startsWith('100,300'), 'hovering shows the point in the picture\'s pixels');
await page.mouse.down();
await page.mouse.move(...P(400, 306), { steps: 5 });
check(await f.locator('.ck-dim-ghost').count() === 1, 'a dashed line follows the drag');
check((await f.locator('.ck-dim-tip').textContent()) === 'hdim 100,300 400,300', 'the drag is read as a horizontal dimension');
await page.mouse.up();
await page.mouse.click(...P(250, 120));
await page.waitForTimeout(200);
const got = await page.evaluate(() => window.got);
check(got[0]?.type === 'dimDraw' && got[0].fence === 7 && got[0].kind === 'hdim' && got[0].x1 === 100 && got[0].x2 === 400, `a drag posts dimDraw (${JSON.stringify(got[0])})`);
check(got[1]?.type === 'dimPick' && got[1].fence === 7 && got[1].x === 250 && got[1].y === 120 && got[1].line === 7, `a click posts dimPick (${JSON.stringify(got[1])})`);
check(await f.locator('.ck-dim-ghost').count() === 0, 'the dashed line goes when the drag ends');
check(await page.frame({ url: /frame\.html$/ }).evaluate(() => window.clicks) === 0, 'the page\'s own click handler does not see them');
// A click selects the figure (frame and handles); dragging the right-hand handle 100 px wider posts dimResize.
const fr = page.frame({ url: /frame\.html$/ });
check(await fr.evaluate(() => document.querySelector('.ck-dimfig').classList.contains('ck-dim-sel')), 'a click selects the figure');
const h = await f.locator('.ck-dim-h-e').boundingBox();
check(h && h.width > 0, 'the handles show on the selected figure');
await page.mouse.move(h.x + h.width / 2, h.y + h.height / 2);
await page.mouse.down();
await page.mouse.move(h.x + h.width / 2 + 100, h.y + h.height / 2, { steps: 5 });
check(Math.round((await f.locator('.ck-dimfig').boundingBox()).width) === 740, 'the figure follows the handle');
await page.mouse.up();
await page.waitForTimeout(200);
const rs = (await page.evaluate(() => window.got)).find(m => m.type === 'dimResize');
check(rs && rs.fence === 7 && rs.width === 740, `a resize posts dimResize with the new width (${JSON.stringify(rs)})`);
// A corner keeps the shape: pulling the bottom edge 50 px down is 100 px wider for a 2:1 picture.
const s2 = await f.locator('.ck-dim-h-s').boundingBox();
await page.mouse.move(s2.x + 4, s2.y + 4); await page.mouse.down();
await page.mouse.move(s2.x + 4, s2.y + 54, { steps: 5 }); await page.mouse.up();
await page.waitForTimeout(200);
const rs2 = (await page.evaluate(() => window.got)).filter(m => m.type === 'dimResize').at(-1);
check(rs2 && rs2.width === 840, `the bottom handle keeps the picture's shape (${JSON.stringify(rs2)})`);
await page.keyboard.press('Escape');
check(!(await fr.evaluate(() => document.querySelector('.ck-dimfig').classList.contains('ck-dim-sel'))), 'Escape unselects it');
check(await fr.evaluate(() => window.clicks) === 0, 'no click reaches the page');

await browser.close();
console.log(fails.length ? `${fails.length} FAIL` : 'all ok');
process.exit(fails.length ? 1 : 0);

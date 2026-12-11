/**
 * Pictures for the eval's whole-screen looks (11 December 2026): a plain screenshot-like drawing of
 * each click case's screen, from the items its canned look lists, so a look that carries a picture
 * carries one with something on it. `npx tsx scripts/eval-pictures.ts` writes eval/pictures/<id>.jpg.
 * Icons with no label (the list says only "button") are drawn from ICONS.
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
// Not a dependency of the app: the machine's own Playwright, which only this script needs.
const { chromium } = createRequire(import.meta.url)('playwright') as typeof import('playwright');
import { ROUGH_EDGES } from '../eval/rough.js';

const ICONS = {
  shuffle: '<path d="M3 6h4l8 12h4M3 18h4l3-4.5M14 10.5 15 6h4M17 3l3 3-3 3M17 15l3 3-3 3" fill="none" stroke="currentColor" stroke-width="2"/>',
  prev: '<path d="M6 5v14M19 5 9 12l10 7z" fill="currentColor" stroke="currentColor" stroke-width="2"/>',
  play: '<path d="M7 4v16l13-8z" fill="currentColor"/>',
  next: '<path d="M18 5v14M5 5l10 7-10 7z" fill="currentColor" stroke="currentColor" stroke-width="2"/>',
  repeat: '<path d="M4 11V8a2 2 0 0 1 2-2h13l-3-3M20 13v3a2 2 0 0 1-2 2H5l3 3" fill="none" stroke="currentColor" stroke-width="2"/>',
  sidebar: '<rect x="3" y="4" width="18" height="16" rx="2" fill="none" stroke="currentColor" stroke-width="2"/><path d="M9 4v16" stroke="currentColor" stroke-width="2"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13" fill="none" stroke="currentColor" stroke-width="2"/>',
  compose: '<rect x="3" y="5" width="14" height="15" rx="2" fill="none" stroke="currentColor" stroke-width="2"/><path d="M10 14l1-3 9-9 2 2-9 9z" fill="none" stroke="currentColor" stroke-width="2"/>',
  format: '<text x="2" y="18" font-size="16" font-family="Helvetica" fill="currentColor">Aa</text>',
};
/** Which icon each unlabeled button in a case is, by id. */
const CASE_ICONS = {
  'look-spotify-icon-shuffle': { e2: 'shuffle', e3: 'prev', e4: 'play', e5: 'next', e6: 'repeat' },
  'look-notes-icon-compose': { e2: 'sidebar', e3: 'trash', e4: 'compose', e5: 'format' },
};
const COLOURS = ['#4a90d9', '#e94e3c', '#611f69', '#25d366', '#1db954', '#1e88e5', '#f5c542', '#3b82f6', '#d97757', '#8e8e93'];

const file = JSON.parse(readFileSync('eval/cases.json', 'utf8'));
const wanted = new Set(['looking', 'clicking', 'picture'].flatMap((e) => ((ROUGH_EDGES as Record<string, readonly string[]>)[e] ?? [])));

const items = (text) => {
  if (!text) return [];
  const a = text.indexOf('<<<SCREEN');
  const b = text.indexOf('SCREEN>>>');
  if (a < 0 || b < a) return [];
  return text.slice(a + 9, b).split('\n').flatMap((l) => {
    const m = /^(e\d+) (.+?)(?: "(.*)")? — (.+)$/.exec(l.trim());
    return m ? [{ id: m[1], kind: m[2], label: (m[3] ?? '').replace(/\\"/g, '"'), where: m[4] }] : [];
  });
};
const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const svg = (name) => `<svg viewBox="0 0 24 24" width="20" height="20">${ICONS[name]}</svg>`;

function html(c) {
  const r = c.results ?? {};
  const front = items(r['look_at_screen'] ?? r['look_near_cursor']);
  const menu = items(r['look_at_screen:menu_bar']);
  const dockAll = [...items(r['look_at_screen:dock']), ...front.filter((i) => i.kind === 'dock icon')];
  const dock = dockAll.length > 0 ? dockAll : ['Finder', 'Google Chrome', 'Slack', 'WhatsApp', 'Spotify', 'Safari', 'Notes', 'Mail', 'Claude', 'Bin'].map((label) => ({ kind: 'dock icon', label }));
  const icons = CASE_ICONS[c.id] ?? {};
  const win = front.filter((i) => !/dock|menu|status icon|notification/.test(i.kind));
  const title = win.find((i) => i.kind === 'window title')?.label ?? '';
  const appName = title.split(/ [-—] /).at(-1) || 'Finder';
  const menus = menu.length > 0 ? menu.filter((m) => !/status|icon/.test(m.kind)).map((m) => m.label) : ['', appName, 'File', 'Edit', 'View', 'Window', 'Help'];
  // Buttons left of the cursor, three or more, are a sidebar (Slack's Home, DMs, Activity); the rest a toolbar.
  const leftButtons = win.filter((i) => i.kind === 'button' && /left of/.test(i.where));
  const sidebarButtons = leftButtons.length >= 3 ? leftButtons : [];
  const toolbar = win.filter((i) => i.kind === 'button' && !sidebarButtons.includes(i));
  const side = win.filter((i) => ['row', 'cell', 'tab'].includes(i.kind) || sidebarButtons.includes(i));
  const fields = win.filter((i) => i.kind.includes('field'));
  const texts = win.filter((i) => ['text', 'link', 'static text'].includes(i.kind));
  const cursorAt = win.find((i) => /at the cursor/.test(i.where));
  const button = (i) => `<span class="btn">${i.label ? esc(i.label) : svg(icons[i.id] ?? 'format')}</span>`;
  return `<!doctype html><html><head><style>
  body{margin:0;width:1440px;height:900px;background:linear-gradient(135deg,#2c5364,#203a43,#0f2027);font:14px -apple-system,Helvetica,Arial,sans-serif;position:relative;overflow:hidden}
  .menubar{height:26px;background:rgba(240,240,240,.92);display:flex;gap:18px;align-items:center;padding:0 14px;font-size:13px}
  .menubar b{font-weight:700}.menubar .right{margin-left:auto;display:flex;gap:14px}
  .win{position:absolute;left:180px;top:70px;width:1080px;height:640px;background:#fff;border-radius:10px;box-shadow:0 20px 60px rgba(0,0,0,.5);overflow:hidden}
  .bar{height:38px;background:#ececec;border-bottom:1px solid #d0d0d0;display:flex;align-items:center;gap:10px;padding:0 12px}
  .dots span{display:inline-block;width:12px;height:12px;border-radius:6px;margin-right:6px}
  .title{font-weight:600;margin:0 12px;color:#333}
  .btn{display:inline-flex;align-items:center;justify-content:center;min-width:28px;height:26px;padding:0 8px;border-radius:6px;background:#fff;border:1px solid #ccc;color:#333}
  .body{display:flex;height:602px}.side{width:220px;background:#f3f3f5;border-right:1px solid #ddd;padding:10px 0}
  .side div{padding:7px 18px;color:#222}.main{flex:1;padding:24px;color:#222}
  .main p{margin:0 0 14px}.main a{color:#1a5fd1;text-decoration:underline;margin-right:20px}
  input{width:60%;height:28px;border:1px solid #bbb;border-radius:6px;padding:0 8px;margin:10px 0;font-size:14px}
  .dock{position:absolute;bottom:8px;left:50%;transform:translateX(-50%);background:rgba(255,255,255,.25);border-radius:18px;padding:8px 10px;display:flex;gap:10px}
  .icon{width:54px;height:54px;border-radius:13px;display:flex;align-items:center;justify-content:center;color:#fff;font-weight:800;font-size:24px}
  .cursor{position:absolute;width:0;height:0;border-left:9px solid transparent;border-right:9px solid transparent;border-bottom:22px solid #000;transform:rotate(-30deg)}
  </style></head><body>
  <div class="menubar"><span></span>${menus.filter((m) => m && m !== 'Apple').map((m, i) => (i === 0 ? `<b>${esc(m)}</b>` : `<span>${esc(m)}</span>`)).join('')}
  <span class="right">${menu.filter((m) => /status|icon/.test(m.kind)).map((m) => `<span>${esc(m.label)}</span>`).join('') || '<span>Wi-Fi</span><span>100%</span>'}<span>Thu 11 Dec 16:40</span></span></div>
  <div class="win"><div class="bar"><span class="dots"><span style="background:#ff5f57"></span><span style="background:#febc2e"></span><span style="background:#28c840"></span></span>
  <span class="title">${esc(title)}</span>${toolbar.map(button).join('')}</div>
  <div class="body"><div class="side">${side.map((i) => `<div>${esc(i.label)}</div>`).join('')}</div>
  <div class="main">${texts.map((t) => (t.kind === 'link' ? `<a>${esc(t.label)}</a>` : `<p>${esc(t.label)}</p>`)).join('')}${fields.map((f) => `<div><input placeholder="${esc(f.label)}"></div>`).join('')}</div></div></div>
  <div class="dock">${dock.map((d, i) => `<div class="icon" style="background:${COLOURS[i % COLOURS.length]}">${esc((d.label || '?').split(',')[0][0])}</div>`).join('')}</div>
  ${cursorAt ? '<div class="cursor" style="left:640px;top:330px"></div>' : '<div class="cursor" style="left:700px;top:420px"></div>'}
  </body></html>`;
}

mkdirSync('eval/pictures', { recursive: true });
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
let n = 0;
for (const c of file.cases) {
  if (!wanted.has(c.id) || !c.results) continue;
  await page.setContent(html(c));
  writeFileSync(`eval/pictures/${c.id}.jpg`, await page.screenshot({ type: 'jpeg', quality: 70 }));
  n++;
}
await browser.close();
console.log(`wrote ${n} pictures`);

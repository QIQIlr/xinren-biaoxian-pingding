// 用网页里同一套计算，检查生成的 index.html 能不能正常算出结果；
// 加 --notify 时，把新出现的异常发到飞书（同一条只发一次）。
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const html = fs.readFileSync(process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : path.join(ROOT, 'index.html'), 'utf8');
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
const el = () => ({ addEventListener() {}, querySelectorAll: () => [], querySelector: () => null, getElementById: () => null });
const ctx = { console, setTimeout, clearTimeout, URL, location: { hash: '' }, localStorage: { getItem: () => null, setItem() {}, removeItem() {} }, document: el(), addEventListener() {}, d3: { sum: (a, f) => a.reduce((s, x, i) => s + (+f(x, i) || 0), 0), max: (a, f) => Math.max(...a.map(f)) } };
ctx.window = ctx; vm.createContext(ctx);
vm.runInContext(scripts[0], ctx); vm.runInContext(scripts[1], ctx);
const get = (id) => { const r = ctx.dash.data(id); if (r.status !== 'ok') throw new Error(id + ' 计算出错：' + r.message); return r.data; };
const cards = get('cards').filter((c) => c['最新月']), qa = get('qa');
if (cards.length < 5) throw new Error('名单人数不对，停止更新');
new vm.Script(scripts[2]);
if (process.env.DUMP) fs.writeFileSync(process.env.DUMP, JSON.stringify({ cards, qa }, null, 1));
console.log('检查通过：' + cards.length + ' 人，' + qa.length + ' 条提示');

if (process.argv.includes('--notify') && process.env.FEISHU_WEBHOOK) {
  const f = path.join(ROOT, 'data', 'notified.json');
  const old = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : [];
  // 按「标题 + 每个人」拆开记，已经提醒过的人不会因为名单变化又提醒一次
  const items = qa.filter((q) => q['提醒']).flatMap((q) => { const i = q['内容'].indexOf('：'), h = q['内容'].slice(0, i), t = h.replace(/（[^）]*）/g, ''); return q['内容'].slice(i + 1).split('、').map((x) => ({ h, x, k: t + '|' + x })); });
  const fresh = items.filter((x) => !old.includes(x.k));
  if (fresh.length) {
    const g = new Map(); fresh.forEach((x) => g.set(x.h, [...(g.get(x.h) || []), x.x]));
    const text = '【新人表现评定】发现 ' + fresh.length + ' 处需要看一下：\n' + [...g].map(([h, xs]) => '\n■ ' + h + '\n' + xs.map((x) => '・' + x).join('\n')).join('\n');
    const r = await fetch(process.env.FEISHU_WEBHOOK, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ msg_type: 'text', content: { text } }) });
    const b = await r.json().catch(() => ({}));
    if (!r.ok || (b.code && b.code !== 0)) throw new Error('飞书提醒没有发出去：' + r.status + ' ' + (b.msg || ''));
    console.log('已提醒 ' + fresh.length + ' 条');
  }
  const now = new Set(items.map((x) => x.k));
  fs.writeFileSync(f, JSON.stringify([...now].sort(), null, 1) + '\n');
}

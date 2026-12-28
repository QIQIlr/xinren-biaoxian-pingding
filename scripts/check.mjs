// 用网页里同一套计算，检查生成的 index.html 能不能正常算出结果；再用另一套独立的写法把关键结果重算一遍，两边必须一样。
// 有任何一处不对就报错退出，这一版网页不会发布。环境变量 QA=文件：把需要人看一下的数据提示写到这个文件。
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const load = (html) => {
  const scripts = [...html.matchAll(/<script(?: id="d3")?>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  if (!/\bd3\s*=/.test(scripts[0].slice(0, 2000))) scripts.unshift('');
  const el = () => ({ addEventListener() {}, querySelectorAll: () => [], querySelector: () => null, getElementById: () => null });
  const ctx = { console: { log() {}, error: (...a) => { throw new Error(a.map(String).join(' ')); } }, setTimeout() {}, clearTimeout() {}, setInterval() {}, URL, location: { hash: '', search: '' }, localStorage: { getItem: () => null, setItem() {}, removeItem() {} }, sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} }, document: el(), addEventListener() {}, d3: { sum: (a, f) => a.reduce((s, x, i) => s + (+f(x, i) || 0), 0), max: (a, f) => Math.max(...a.map(f)) } };
  ctx.window = ctx; vm.createContext(ctx);
  scripts.slice(0, 3).forEach((s) => vm.runInContext(s, ctx));
  scripts.slice(3).forEach((s) => new vm.Script(s));
  const get = (id) => { const r = ctx.dash.data(id); if (r.status !== 'ok') throw new Error(id + ' 计算出错：' + r.message); return r.data; };
  return { get, d3: vm.runInContext('d3', ctx), part: String((ctx.NV_STATUS || {})['WMS截至'] || '').slice(0, 10) };      // part：白天手动同步过、还没结束的那一天
};
const fail = (t) => { throw new Error(t); };
const file = process.argv[2] || path.join(ROOT, 'index.html');
const now = load(fs.readFileSync(file, 'utf8'));
for (const k of ['max', 'sum', 'select', 'scaleBand', 'scaleLinear']) if (typeof now.d3[k] !== 'function') fail('画图用的程序不完整');
const get = now.get, all = get('cards'), cards = all.filter((c) => c['最新月']), qa = get('qa'), days = get('days'), evals = get('evals'), people = get('people'), daily = get('daily');
if (cards.length < 5) fail('名单人数不对');

// ---- 独立重算一：每个人的标签 = 日期最新的一次综合评定 ----
const today = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10), P = new Map(people.map((p) => [p['姓名'], p]));
const label = new Map();
for (const e of evals) { const n = e['姓名'], d = e['评定日期'], v = e['综合评定']; if (!v || d > today || d > ((P.get(n) || {})['状态日期'] || '9999')) continue; const o = label.get(n); if (!o || d >= o.d) label.set(n, { d, v }); }
for (const c of cards) { const want = (label.get(c['姓名']) || { v: '未评定' }).v; if (!c['去向'] && c['综合评定'] !== want) fail('标签和最新评定不一致：' + c['姓名'] + '（看板 ' + c['综合评定'] + '，应为 ' + want + '）'); }
// ---- 独立重算一之二：每个人的仓库 = 日期最新的一次评定里选的仓库，没有写的是瑞江仓库 ----
const WH = ['瑞江仓库', '松户仓库'], place = new Map();
for (const e of evals) { const n = e['姓名'], d = e['评定日期'], w = e['仓库'] || WH[0]; if (!WH.includes(w)) fail('「仓库」的内容不正确：' + n + ' ' + w); if (d > today || d > ((P.get(n) || {})['状态日期'] || '9999')) continue; const o = place.get(n); if (!o || d >= o.d) place.set(n, { d, w }); }
for (const c of cards) { const want = (place.get(c['姓名']) || { w: WH[0] }).w; if (c['仓库'] !== want) fail('仓库和最新评定不一致：' + c['姓名'] + '（看板 ' + c['仓库'] + '，应为 ' + want + '）'); }
// ---- 独立重算二：有 WMS 记录的日子，看板上的作业量必须就是 WMS 的数 ----
const W = new Map(daily.map((r) => [r['姓名'] + '|' + r['日期'], r]));
for (const r of days) { const w = W.get(r['姓名'] + '|' + r['日期']); if (w) { for (const k of ['拣货包裹', '增值任务', '上架件数']) if (+r[k] !== +(w[k] || 0)) fail('作业量和 WMS 不一致：' + r['姓名'] + ' ' + r['日期']); } else if (r['来源'] !== '组长填写') fail('作业量没有来源：' + r['姓名'] + ' ' + r['日期']); }
// ---- 独立重算二之二：WMS 的每一条记录，日历上都要写出来，做了几种活就写几种（移走以后的除外）----
const cal = new Map(all.flatMap((c) => c['月历'].map((d) => [c['姓名'] + '|' + d['日期'], d])));
const roll = new Set([...people.map((p) => p['姓名']), ...evals.map((e) => e['姓名'])]);     // 改过名字、已经不在名单里的，下次对账会自动清掉
for (const [k, w] of W) {
  const [n, d] = k.split('|'); if (!roll.has(n) || d > ((P.get(n) || {})['状态日期'] || '9999')) continue;
  const c = cal.get(k); if (!c || !c['来了']) fail('WMS 有记录，日历上没有：' + k.replace('|', ' '));
  const want = { 拣货: +w['拣货包裹'], 增值: +w['增值任务'], 上架: +w['上架件数'] }, got = Object.fromEntries(c['做'].map((x) => [x[0], x[1]]));
  for (const t in want) if ((got[t] || 0) !== (want[t] || 0)) fail('日历上的' + t + '和 WMS 不一致：' + k.replace('|', ' '));
}
// ---- 独立重算三：完成率必须是正常的数字 ----
for (const r of days) if (r['达成率'] != null && !(r['达成率'] >= 0 && r['达成率'] < 100000)) fail('完成率算不出来：' + r['姓名'] + ' ' + r['日期']);
// ---- 独立重算四：「建议优化」的人，名单和卡片必须对得上，一个不多一个不少 ----
for (const p of people) if (p['建议'] && p['建议'] !== '建议优化') fail('「建议」的内容不正确：' + p['姓名']);
for (const c of cards) if (!!c['建议'] !== !!(P.get(c['姓名']) || {})['建议']) fail('「建议优化」和名单对不上：' + c['姓名']);
const dup = new Set(); for (const c of all) { const k = c['姓名'] + '|' + c['月键']; if (dup.has(k)) fail('同一个人出现了两张卡片：' + c['姓名']); dup.add(k); }

// ---- 和上一版比：一次更新最多动一两条，突然少了很多说明数据丢了 ----
let prev = null;
let old = '';
try { const o = load(execFileSync('git', ['show', 'HEAD:index.html'], { cwd: ROOT, maxBuffer: 1 << 28 }).toString()); prev = o.get; old = o.part; prev('cards'); } catch (e) { prev = null; }
if (prev && !process.env.NO_COMPARE) {
  // 还没结束的那一天，组长后来交了评定就先不用 WMS 的数，条数会变少，不算丢数据
  const cnt = (g, id) => g(id).filter((r) => id !== 'daily' || (r['日期'] !== now.part && r['日期'] !== old)).length, lost = (id) => cnt(prev, id) - cnt(get, id);
  if (lost('people') > 0) fail('人员表少了 ' + lost('people') + ' 人');
  if (lost('evals') > 3) fail('评定突然少了 ' + lost('evals') + ' 条');
  if (lost('daily') > 3) fail('作业记录突然少了 ' + lost('daily') + ' 条');
  if (lost('att') > 0) fail('考勤记录少了 ' + lost('att') + ' 条');
}
if (process.env.DUMP) fs.writeFileSync(process.env.DUMP, JSON.stringify({ cards, qa }, null, 1));
if (process.env.QA) fs.writeFileSync(process.env.QA, JSON.stringify({ 需要核对: qa.filter((q) => q['提醒']).map((q) => q['内容']), 缺会社: cards.filter((c) => c['派遣会社'] === '未知' && !c['去向']).map((c) => c['姓名']) }));
console.log('检查通过：' + cards.length + ' 人，' + evals.length + ' 条评定，' + qa.length + ' 条提示');

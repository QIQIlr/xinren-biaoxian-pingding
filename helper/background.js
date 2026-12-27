// 只做一件事：看板上点「同步派遣会社」时，用这个浏览器里已经登录的飞书读一次到岗登记表，
// 找出看板上这些人的派遣公司。登记表的其他内容不取出、不保存、不发给任何人；只读，不会改登记表。
importScripts('names.js');

// 比对名字用：繁体变简体，去掉空格、括号里的备注、末尾的数字
const key = (s) => { const t = simple(String(s == null ? '' : s).normalize('NFKC')).replace(/\s+/g, ''); return (t.replace(/\([^)]*\)?/g, '').replace(/\d+$/, '') || t).toUpperCase(); };

const parse = (link) => {
  const m = /^https:\/\/([a-z0-9-]+\.feishu\.cn)\/base\/([A-Za-z0-9]+)\/?\?([^#]*)/.exec(String(link || '')), q = m && new URLSearchParams(m[3]);
  return q && q.get('table') ? { url: 'https://' + m[1] + '/space/api/v1/bitable/' + m[2] + '/clientvars?' + new URLSearchParams(Object.assign({ tableID: q.get('table') }, q.get('view') ? { viewID: q.get('view') } : {}, { recordLimit: '3000' })) } : null;
};

// 也会放到飞书页面里执行，所以不用外面的任何变量
const read = async (url) => {
  try {
    const r = await fetch(url, { credentials: 'include' }), t = await r.text();
    let j; try { j = JSON.parse(t); } catch (e) { return { bad: 'login' }; }
    return j.code === 5 ? { bad: 'login' } : j.code || !j.data || !j.data.table ? { bad: 'deny' } : { table: j.data.table };
  } catch (e) { return { bad: 'net' }; }
};

// 后台直接读不行时，开一个飞书页面在里面读；要是没登录，正好停在登录页
const readInTab = async (link, url) => {
  const tab = await chrome.tabs.create({ url: link, active: false });
  for (let i = 0; i < 40; i++) {
    await new Promise((ok) => setTimeout(ok, 500));
    const t = await chrome.tabs.get(tab.id).catch(() => null);
    if (!t) return { bad: 'login' };                                  // 页面被关掉了
    if (/^https:\/\/accounts\./.test(t.url || '')) break;
    if (t.status !== 'complete') continue;
    const [x] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: read, args: [url] }).catch(() => [{}]);
    const r = (x && x.result) || { bad: 'net' };                       // 页面本身就打不开
    if (r.bad !== 'login') { chrome.tabs.remove(tab.id).catch(() => {}); return r; }
    break;
  }
  await chrome.tabs.update(tab.id, { active: true }).catch(() => {});
  return { bad: 'login' };
};

const lookup = async ({ link, names, known }) => {
  const a = parse(link); if (!a) return { error: 'link' };
  let x = await read(a.url);
  if (x.bad) x = await readInTab(link, a.url);
  if (x.bad) return { error: x.bad };
  let t;
  try { t = JSON.parse(await new Response(new Blob([Uint8Array.from(atob(x.table), (c) => c.charCodeAt(0))]).stream().pipeThrough(new DecompressionStream('gzip'))).text()); } catch (e) { return { error: 'changed' }; }
  const F = t.fieldMap || {}, id = (...n) => Object.keys(F).find((k) => n.includes(simple(F[k].name || '').trim()));
  const N = id('姓名'), C = id('派遣公司', '派遣会社'), W = id('工作地');
  const text = (v) => (v == null ? '' : Array.isArray(v) ? v.map(text).join('') : typeof v === 'object' ? text(v.text == null ? v.name : v.text) : String(v));
  const cell = (r, f) => {
    const v = f && r[f] ? r[f].value : null, o = (f && F[f].property && F[f].property.options) || [];
    const hit = o.find((y) => y.id === (Array.isArray(v) ? v[0] : v)); return (hit ? hit.name : text(v)).trim();
  };
  const rows = Object.values(t.recordMap || {}).map((r) => ({ name: cell(r, N), company: cell(r, C), place: cell(r, W) })).filter((r) => r.name && r.company).map((r) => Object.assign(r, { k: key(r.name) }));
  if (!N || !C || !rows.length) return { error: 'changed' };
  const uniq = (l) => [...new Set(l)], have = new Set((known || []).map(key));
  return {
    list: (names || []).map((name) => {
      const k = key(name), m = rows.filter((r) => r.k === k), near = m.filter((r) => !r.place || r.place.includes('瑞江')), cos = uniq(near.map((r) => r.company));
      if (cos.length === 1) return { name, company: cos[0] };
      if (cos.length) return { name, many: cos };
      if (m.length) return { name, place: uniq(m.map((r) => r.place)).join('、'), maybe: m[0].company };
      // 登记表里没有：三个字以上、同在瑞江、只差一个字的列出来，可能是写错了
      const like = k.length < 3 ? [] : rows.filter((r) => (!r.place || r.place.includes('瑞江')) && !have.has(r.k) && r.k.length === k.length && [...r.k].filter((c, i) => c !== k[i]).length === 1);
      return { name, like: uniq(like.map((r) => r.name)).slice(0, 2).map((n) => ({ name: n, company: like.find((r) => r.name === n).company })) };
    }),
  };
};

chrome.runtime.onMessage.addListener((m, from, reply) => {
  lookup(m || {}).then(reply, () => reply({ error: 'changed' }));
  return true;
});

(function(){
  const RAW = __RAW__;
  // 标准 CSV 解析：支持引号、引号里的逗号、换行和 "" 转义
  const parse = (t) => {
    t = t.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
    const rows = []; let row = [], f = '', q = false;
    for (let i = 0; i < t.length; i++) {
      const c = t[i];
      if (q) { if (c === '"') { if (t[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
      else if (c === '"') q = true;
      else if (c === ',') { row.push(f); f = ''; }
      else if (c === '\n') { row.push(f); rows.push(row); row = []; f = ''; }
      else f += c;
    }
    if (f !== '' || row.length) { row.push(f); rows.push(row); }
    const H = rows.shift() || [];
    return rows.filter((r) => r.some((v) => v !== '')).map((r) => { const o = {}; H.forEach((h, i) => { const v = r[i]; o[h] = v === undefined || v === '' ? null : v; }); return o; });
  };
  const src = {}; for (const k in RAW) src[k] = { status: 'ok', data: parse(RAW[k]) }; src.notes = { status: 'ok', data: [] };
  const calcs = {}, draws = [], P = {}; let cache = {};
  const data = (id) => {
    if (src[id]) return src[id];
    if (cache[id]) return cache[id];
    const c = calcs[id]; if (!c) return { status: 'missing', data: [] };
    try { cache[id] = { status: 'ok', data: c.fn(...c.inputs.map((i) => data(i).data)) }; }
    catch (e) { console.error(id, e); cache[id] = { status: 'error', data: null, message: String(e) }; }
    return cache[id];
  };
  const run = () => draws.forEach(([n, fn]) => document.querySelectorAll('[data-draw="' + n + '"]').forEach((el) => { try { fn(el); } catch (e) { console.error(n, e); } }));
  window.dash = {
    calc: (id, o) => { calcs[id] = o; }, data, draw: (n, fn) => { draws.push([n, fn]); },
    params: () => Object.assign({}, P),
    setParams: (o) => { for (const k in o) { if (o[k] == null) delete P[k]; else P[k] = o[k]; } run(); },
    resetParams: () => { for (const k in P) delete P[k]; run(); },
    onData: (fn) => fn(), refresh: () => {}, setLink: () => {},
    colors: ['#3b6fd8', '#9b59d0', '#e07b39', '#2a9d8f'],
  };
  // ===== 管理模式：只有在网址后面加 #admin 并填过密钥的浏览器才有按钮，别人打开看不到 =====
  const REPO = 'QIQIlr/xinren-biaoxian-pingding', K = 'nv-admin-key', PEND = 'nv-pending', PENDCO = 'nv-pending-co';
  const get = (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } };
  const put = (k, v) => { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) { /* 浏览器不允许保存时忽略 */ } };
  const jst = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
  const pending = () => { try { return JSON.parse(get(PEND) || '{}') || {}; } catch (e) { return {}; } };
  const pendCo = () => { try { return JSON.parse(get(PENDCO) || '{}') || {}; } catch (e) { return {}; } };
  const basePeople = src.people.data;
  // 刚点完、服务器还没更新好的这几分钟，先在本机按新状态显示；10 分钟后以服务器为准
  const overlay = () => {
    const p = pending(), now = Date.now(); let changed = false;
    for (const n in p) {
      const b = basePeople.find((x) => x['姓名'] === n);
      if (now - p[n].at > 6e5 || ((b && b['状态']) || '') === p[n].status) { delete p[n]; changed = true; }
    }
    if (changed) put(PEND, Object.keys(p).length ? JSON.stringify(p) : null);
    const seen = new Set();
    const rows = basePeople.map((x) => { seen.add(x['姓名']); const q = p[x['姓名']]; return q ? Object.assign({}, x, { 状态: q.status || null, 状态日期: q.date || null }) : x; });
    for (const n in p) if (!seen.has(n)) rows.push({ 姓名: n, 状态: p[n].status || null, 状态日期: p[n].date || null });
    const c = pendCo(); let cc = false;
    for (const n in c) {
      const b = basePeople.find((x) => x['姓名'] === n);
      if (now - c[n].at > 6e5 || (b && b['派遣会社'] === c[n].co)) { delete c[n]; cc = true; continue; }
      const k = rows.findIndex((x) => x['姓名'] === n);
      if (k >= 0) rows[k] = Object.assign({}, rows[k], { 派遣会社: c[n].co }); else rows.push({ 姓名: n, 派遣会社: c[n].co });
    }
    if (cc) put(PENDCO, Object.keys(c).length ? JSON.stringify(c) : null);
    src.people = { status: 'ok', data: rows }; cache = {};
  };
  overlay();
  const post = async (type, payload) => {
    const key = get(K); if (!key) throw new Error('还没有填密钥');
    let res;
    try {
      res = await fetch('https://api.github.com/repos/' + REPO + '/dispatches', { method: 'POST', headers: { Authorization: 'Bearer ' + key, Accept: 'application/vnd.github+json', 'Content-Type': 'application/json' }, body: JSON.stringify({ event_type: type, client_payload: payload }) });
    } catch (e) { throw new Error('网络连不上 GitHub，请稍后再试'); }
    if (res.status === 401) throw new Error('密钥已失效，请重新填写');
    if (res.status === 403 || res.status === 404) throw new Error('这个密钥没有权限修改看板');
    if (!res.ok) throw new Error('没有成功（' + res.status + '），请稍后再试');
  };
  const send = async (name, status) => {
    const date = status ? jst() : '';
    await post('set-status', { name, status, date });
    const p = pending(); p[name] = { status, date, at: Date.now() }; put(PEND, JSON.stringify(p)); overlay();
  };
  const sendCo = async (name, company) => {
    await post('set-company', { name, company });
    const p = pendCo(); p[name] = { co: company, at: Date.now() }; put(PENDCO, JSON.stringify(p)); overlay();
  };
  const mk = (tag, text, cls) => { const e = document.createElement(tag); if (text != null) e.textContent = text; if (cls) e.className = cls; return e; };
  const btn = (text, fn, go) => { const b = mk('button', text, 'nv-act' + (go ? ' go' : '')); b.type = 'button'; b.addEventListener('click', fn); return b; };
  window.NV_HOST = {
    canEdit: () => !!get(K),
    // 派遣会社未知的人：管理模式下直接选，选完自动保存
    company: (name) => {
      const box = mk('span', null, 'nv-co'), sel = mk('select', null, 'dash-select'); sel.setAttribute('aria-label', name + '的派遣会社');
      [['', '选择会社…'], ...src.companies.data.map((x) => [x['名称'], x['名称']])].forEach(([v, t]) => { const o = mk('option', t); o.value = v; sel.append(o); });
      const note = mk('span', '', 'c-bad'); note.setAttribute('role', 'status');
      sel.addEventListener('change', async () => {
        if (!sel.value) return;
        sel.disabled = true; note.textContent = '';
        try { await sendCo(name, sel.value); window.dash.setParams({ who: name }); } catch (e) { sel.disabled = false; sel.value = ''; note.textContent = e.message; }
      });
      box.append(sel, note); return box;
    },
    actions: (r) => {
      const box = mk('div', null, 'nv-acts'); box.setAttribute('aria-live', 'polite');
      const idle = (msg) => {
        box.replaceChildren();
        if (msg) box.append(mk('span', msg, 'c-bad'));
        if (r['去向']) box.append(btn('恢复评定', () => ask('')));
        else box.append(btn('已留用', () => ask('已留用')), btn('已优化', () => ask('已优化')));
      };
      const ask = (st) => {
        const ok = btn('确定', async () => {
          ok.disabled = true; no.disabled = true; ok.textContent = '提交中…';
          try { await send(r['姓名'], st); window.dash.setParams({ who: r['姓名'] }); } catch (e) { idle(e.message); }
        }, true);
        const no = btn('取消', () => idle());
        box.replaceChildren(mk('span', st ? '把' + r['姓名'] + '移到「' + st + '」？之后不再更新评定' : '把' + r['姓名'] + '移回名单，继续更新评定？'), ok, no);
        ok.focus();
      };
      if (pending()[r['姓名']]) box.append(mk('span', '已提交，约 2 分钟后所有人都能看到', 'nv-sub')); else idle();
      return box;
    },
  };
  const adminPanel = () => {
    const old = document.getElementById('nv-admin'); if (old) old.remove();
    if (!/admin/.test(location.hash)) return;
    const host = document.querySelector('.nv'); if (!host) return;
    const sec = mk('section', null, 'nv-panel'); sec.id = 'nv-admin';
    sec.append(mk('h3', '管理模式', 'nv-h'));
    if (get(K)) {
      sec.append(mk('p', '这个浏览器已经开启。每个人的卡片右上角会有「已留用」「已优化」按钮，领导打开看不到。', 'nv-sub'));
      const a = mk('div', null, 'nv-acts'); a.style.justifyContent = 'flex-start'; a.style.marginTop = '12px';
      a.append(btn('退出管理模式', () => { put(K, null); adminPanel(); run(); })); sec.append(a);
    } else {
      sec.append(mk('p', '填一次密钥就行，只保存在这个浏览器里。请不要在公用电脑上填。', 'nv-sub'));
      const f = mk('form', null, 'nv-acts'); f.style.justifyContent = 'flex-start'; f.style.marginTop = '12px';
      const i = mk('input'); i.type = 'password'; i.autocomplete = 'off'; i.setAttribute('aria-label', 'GitHub 密钥'); i.placeholder = '粘贴 GitHub 密钥'; i.className = 'dash-select'; i.style.minWidth = '240px'; i.style.minHeight = '40px';
      const b = mk('button', '保存', 'nv-act go'); b.type = 'submit';
      f.append(i, b); f.addEventListener('submit', (e) => { e.preventDefault(); const v = i.value.trim(); if (!v) return; put(K, v); adminPanel(); run(); });
      sec.append(f);
    }
    host.insertBefore(sec, host.children[1] || null);
  };
  window.addEventListener('hashchange', adminPanel);
  document.addEventListener('DOMContentLoaded', adminPanel);
  window.__runDraws = run;
  let t; window.addEventListener('resize', () => { clearTimeout(t); t = setTimeout(run, 150); });
})();

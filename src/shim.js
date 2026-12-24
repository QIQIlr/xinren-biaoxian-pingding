(function(){
  const STATUS = __STATUS__;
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
  let after = () => {};
  const run = () => { draws.forEach(([n, fn]) => document.querySelectorAll('[data-draw="' + n + '"]').forEach((el) => { try { fn(el); } catch (e) { console.error(n, e); } })); after(); };
  window.dash = {
    calc: (id, o) => { calcs[id] = o; }, data, draw: (n, fn) => { draws.push([n, fn]); },
    params: () => Object.assign({}, P),
    setParams: (o) => { for (const k in o) { if (o[k] == null) delete P[k]; else P[k] = o[k]; } run(); },
    resetParams: () => { for (const k in P) delete P[k]; run(); },
    onData: (fn) => fn(), refresh: () => {}, setLink: () => {},
    colors: ['#3b6fd8', '#9b59d0', '#e07b39', '#2a9d8f'],
  };
  // ===== 管理模式：只有在网址后面加 #admin 并填过密钥的浏览器才有按钮，别人打开看不到 =====
  const REPO = 'QIQIlr/xinren-biaoxian-pingding', K = 'nv-admin-key', PEND = 'nv-pending', PENDCO = 'nv-pending-co', PENDADV = 'nv-pending-adv', DRAFT = 'nv-adv-draft';
  let keeps = true; const mem = {};      // 浏览器不允许保存时（无痕模式等），先记在内存里，至少这一次打开期间有效
  try { localStorage.setItem('nv-t', '1'); localStorage.removeItem('nv-t'); } catch (e) { keeps = false; }
  const get = (k) => { if (!keeps) return k in mem ? mem[k] : null; try { return localStorage.getItem(k); } catch (e) { return null; } };
  const put = (k, v) => { if (!keeps) { if (v == null) delete mem[k]; else mem[k] = v; return; } try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) { /* 存满了时忽略 */ } };
  const jst = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
  const pending = () => { try { return JSON.parse(get(PEND) || '{}') || {}; } catch (e) { return {}; } };
  const pendCo = () => { try { return JSON.parse(get(PENDCO) || '{}') || {}; } catch (e) { return {}; } };
  const pendAdv = () => { try { return JSON.parse(get(PENDADV) || '{}') || {}; } catch (e) { return {}; } };
  // 写到一半的建议理由：换去看别人、没有保存成功时都不会丢，下次点开还在
  const drafts = () => { try { return JSON.parse(get(DRAFT) || '{}') || {}; } catch (e) { return {}; } };
  const draft = (n, t) => { const d = drafts(); if (t) d[n] = t; else delete d[n]; put(DRAFT, Object.keys(d).length ? JSON.stringify(d) : null); };
  // ===== 领导专用链接：网址后面带 #lead=…，打开一次以后，这个浏览器里每张卡片右上角多一个「标为已优化」 =====
  // 点了以后发给飞书里的流程，由它转给后台（密钥在飞书里，网页和链接里都没有）。后台只收「已优化」和撤回领导自己标的，别的都改不了
  const LEAD = 'nv-lead', LEADRE = /^[a-z0-9-]{2,40}\.[A-Za-z0-9_-]{16,64}$/;
  const lead = () => { const v = get(LEAD); return v && LEADRE.test(v) ? v : ''; };
  const takeLead = () => {
    const m = /^#lead=(.*)$/.exec(location.hash); if (!m || !LEADRE.test(m[1])) return false;
    put(LEAD, m[1]);
    if (keeps) history.replaceState(null, '', location.pathname + location.search);      // 地址栏里不留，免得复制网址时一起发给别人
    return true;
  };
  takeLead();
  const basePeople = src.people.data;
  // 刚点完、服务器还没更新好的这几分钟，先在本机按新状态显示。过了 10 分钟会重新打开一次最新网页核对：
  // 还是没变，说明没有保存成功，在页面顶部用红字提醒，不会悄悄变回去
  const FAIL = 'nv-failed', LOADED = Date.now(), fails = () => { try { return JSON.parse(get(FAIL) || '{}') || {}; } catch (e) { return {}; } };
  const late = (x) => Date.now() - x.at > 6e5, sure = (x) => LOADED - x.at > 6e5;
  const failed = (n, what) => { const f = fails(); f[n] = what; put(FAIL, JSON.stringify(f)); };
  const overlay = () => {
    const p = pending(); let changed = false;
    for (const n in p) {
      const b = basePeople.find((x) => x['姓名'] === n);
      const same = ((b && b['状态']) || '') === p[n].status;
      if (!same && sure(p[n])) failed(n, p[n].status ? '移到「' + p[n].status + '」' : '移回名单');
      if (same || sure(p[n])) { delete p[n]; changed = true; }
    }
    if (changed) put(PEND, Object.keys(p).length ? JSON.stringify(p) : null);
    const seen = new Set();
    const rows = basePeople.map((x) => { seen.add(x['姓名']); const q = p[x['姓名']]; return q ? Object.assign({}, x, { 状态: q.status || null, 状态日期: q.date || null, 状态来源: q.by || null }, q.status === '已留用' ? { 建议: null, 建议理由: null, 建议日期: null } : null) : x; });
    for (const n in p) if (!seen.has(n)) rows.push({ 姓名: n, 状态: p[n].status || null, 状态日期: p[n].date || null, 状态来源: p[n].by || null });
    const merge = (n, o) => { const k = rows.findIndex((x) => x['姓名'] === n); if (k >= 0) rows[k] = Object.assign({}, rows[k], o); else rows.push(Object.assign({ 姓名: n }, o)); };
    const c = pendCo(); let cc = false;
    for (const n in c) {
      const b = basePeople.find((x) => x['姓名'] === n);
      const same = !!b && b['派遣会社'] === c[n].co;
      if (!same && sure(c[n])) failed(n, '派遣会社改成' + c[n].co);
      if (same || sure(c[n])) { delete c[n]; cc = true; continue; }
      merge(n, { 派遣会社: c[n].co });
    }
    if (cc) put(PENDCO, Object.keys(c).length ? JSON.stringify(c) : null);
    const v = pendAdv(); let vc = false;
    for (const n in v) {
      const b = basePeople.find((x) => x['姓名'] === n);
      const same = ((b && b['建议']) || '') === v[n].advice && ((b && b['建议理由']) || '') === v[n].reason;
      if (same) draft(n, ''); else if (sure(v[n])) failed(n, v[n].advice ? '标成「建议优化」' : '的「建议优化」撤回');
      if (same || sure(v[n])) { delete v[n]; vc = true; continue; }
      merge(n, { 建议: v[n].advice || null, 建议理由: v[n].reason || null, 建议日期: v[n].date || null });
    }
    if (vc) put(PENDADV, Object.keys(v).length ? JSON.stringify(v) : null);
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
    const p = pending(); p[name] = { status, date, at: Date.now() }; put(PEND, JSON.stringify(p));
    if (status === '已留用') { const v = pendAdv(); if (v[name]) { delete v[name]; put(PENDADV, Object.keys(v).length ? JSON.stringify(v) : null); } }   // 决定留下，建议跟着撤掉
    overlay();
  };
  // 领导点的：status 只有「已优化」和空（撤回）。text 是飞书发给管理人的那句话，q 由飞书原样转给后台
  const sendLead = async (name, status) => {
    const [org, id] = lead().split('.'), date = status ? jst() : '';
    const text = status ? '领导把「' + name + '」标为「已优化」。看板几分钟后更新，之后不再更新这个人的评定和数据。要改回来，在卡片右上角点「恢复评定」。' : '领导撤回了「' + name + '」的「已优化」。这个人回到名单，继续更新评定和数据。';
    try {
      // 飞书不让别的网站读它的回复，这里只知道有没有送出去；到底有没有保存成功，10 分钟后由 overlay 核对，没成功会用红字提醒
      await fetch('https://' + org + '.feishu.cn/base/automation/webhook/event/' + id, { method: 'POST', mode: 'no-cors', credentials: 'omit', keepalive: true, headers: { 'Content-Type': 'text/plain;charset=UTF-8' }, body: JSON.stringify({ text, q: new URLSearchParams({ name, status }).toString() }) });
    } catch (e) { throw new Error('网络连不上，请稍后再试'); }
    const p = pending(); p[name] = { status, date, by: status ? '领导' : '', at: Date.now() }; put(PEND, JSON.stringify(p)); overlay();
  };
  // 给领导的建议；advice 为空表示撤回。空白的处理方式和后台一致，这样才能核对有没有保存成功
  const tidy = (t) => String(t == null ? '' : t).replace(/[\u0000-\u001f\u007f-\u009f\ufeff\s]+/g, ' ').trim();
  const sendAdv = async (name, advice, text) => {
    const reason = advice ? tidy(text) : '', date = advice ? jst() : '';
    await post('set-advice', { name, advice, reason, date });
    const v = pendAdv(); v[name] = { advice, reason, date, at: Date.now() }; put(PENDADV, JSON.stringify(v)); overlay();
  };
  const sendCo = async (list) => {
    await post('set-company', { list });
    const p = pendCo(); list.forEach((x) => { p[x.name] = { co: x.company, at: Date.now() }; }); put(PENDCO, JSON.stringify(p)); overlay();
  };
  const mk = (tag, text, cls) => { const e = document.createElement(tag); if (text != null) e.textContent = text; if (cls) e.className = cls; return e; };
  const btn = (text, fn, go) => { const b = mk('button', text, 'nv-act' + (go ? ' go' : '')); b.type = 'button'; b.addEventListener('click', fn); return b; };
  // 移动之前再问一次；没有成功就回到原来的按钮，并写明原因
  const askMove = (box, r, st, go, back) => {
    const n = r['姓名'], ok = btn('确定', async () => {
      ok.disabled = true; no.disabled = true; ok.textContent = '提交中…';
      try { await go(n, st); window.dash.setParams({ who: n }); } catch (e) { back(e.message); }
    }, true);
    const no = btn('取消', () => back());
    box.replaceChildren(mk('span', st ? '把' + n + '移到「' + st + '」？之后不再更新评定' : '把' + n + '移回名单，继续更新评定？'), ok, no);
    ok.focus();
  };
  let openAdv = null;      // 当前卡片上「填写建议」的入口
  window.NV_HOST = {
    canEdit: () => !!get(K),
    // 给领导的建议：note 是大家都能看到的那一块，这里加上「修改」「撤回建议」；还没有建议时，留出填写的位置
    advice: (r, note) => {
      const n = r['姓名'], slot = mk('div', null, 'nv-adv-slot'), acts = mk('div', null, 'nv-acts'); acts.setAttribute('aria-live', 'polite');
      const view = (msg) => {
        acts.replaceChildren();
        if (msg) acts.append(mk('span', msg, 'c-bad'));
        if (pendAdv()[n]) acts.append(mk('span', '已提交，约 2 分钟后所有人都能看到', 'nv-sub'));
        if (note && !r['去向']) acts.append(btn('修改', () => edit()), btn('撤回建议', drop));
        if (note) { note.firstElementChild.append(acts); slot.replaceChildren(note); } else if (acts.childNodes.length) slot.replaceChildren(acts); else slot.replaceChildren();
      };
      const drop = () => {
        const ok = btn('确定', async () => {
          ok.disabled = true; no.disabled = true; ok.textContent = '提交中…';
          try { await sendAdv(n, '', ''); draft(n, ''); window.dash.setParams({ who: n }); } catch (e) { view(e.message); }
        }, true);
        const no = btn('取消', () => view());
        acts.replaceChildren(mk('span', '撤回对' + n + '的建议？'), ok, no); ok.focus();
      };
      const edit = () => {
        const f = mk('form', null, 'nv-adv nv-enter'), h = mk('label', '建议优化：' + n, 'nv-adv-h'), t = mk('textarea', null, 'nv-adv-in'), a = mk('div', null, 'nv-acts'), err = mk('span', '', 'c-bad');
        err.setAttribute('role', 'alert'); h.htmlFor = t.id = 'nv-adv-in';
        t.rows = 2; t.maxLength = 200; t.placeholder = '写给领导看的理由，可以不填'; t.value = drafts()[n] || r['建议理由'] || '';
        t.addEventListener('input', () => draft(n, t.value));
        const ok = mk('button', r['建议'] ? '保存' : '提交', 'nv-act go'); ok.type = 'submit'; const text = ok.textContent;
        const no = btn('取消', () => { draft(n, ''); view(); });
        f.addEventListener('submit', async (e) => {
          e.preventDefault(); if (ok.disabled) return;
          ok.disabled = true; no.disabled = true; t.readOnly = true; ok.textContent = '提交中…'; err.textContent = '';
          try { await sendAdv(n, '建议优化', t.value); window.dash.setParams({ who: n }); } catch (x) { ok.disabled = false; no.disabled = false; t.readOnly = false; ok.textContent = text; err.textContent = x.message; }
        });
        a.append(ok, no, err); f.append(h, t, mk('p', '有网页链接的人都能看到这段话。', 'nv-sub'), a); slot.replaceChildren(f);
        t.focus(); t.setSelectionRange(t.value.length, t.value.length);
      };
      openAdv = edit; view(); return slot;
    },
    // 派遣会社未知的人：管理模式下直接选，选完自动保存
    company: (name) => {
      const box = mk('span', null, 'nv-co'), sel = mk('select', null, 'dash-select'); sel.setAttribute('aria-label', name + '的派遣会社');
      [['', '选择会社…'], ...src.companies.data.map((x) => [x['名称'], x['名称']])].forEach(([v, t]) => { const o = mk('option', t); o.value = v; sel.append(o); });
      const note = mk('span', '', 'c-bad'); note.setAttribute('role', 'status');
      sel.addEventListener('change', async () => {
        if (!sel.value) return;
        sel.disabled = true; note.textContent = '';
        try { await sendCo([{ name, company: sel.value }]); window.dash.setParams({ who: name }); } catch (e) { sel.disabled = false; sel.value = ''; note.textContent = e.message; }
      });
      box.append(sel, note); return box;
    },
    // 用户说「同步派遣会社」时，Claude 去到岗登记表查，再用这两个入口写进来。missing 列出还缺的人；
    // fill 收查到的结果，会社名照登记表原样传就行（VUP_ 这类前缀、显示不全的省略号都认得）。已经填好的不会被改掉
    missing: () => (data('cards').data || []).filter((c) => c['最新月'] && c['派遣会社'] === '未知').map((c) => c['姓名']),
    fill: async (list) => {
      const cos = src.companies.data.map((x) => x['名称']), cards = (data('cards').data || []).filter((c) => c['最新月']), ok = [], no = [];
      for (const x of Array.isArray(list) ? list : []) {
        const n = String(x.name || '').replace(/\s+/g, ''), c = cards.find((y) => y['姓名'] === n), t = String(x.company || '').trim().replace(/^[A-Za-z0-9]+_/, '').replace(/\s*(…|\.{2,})$/, '');
        let hit = cos.filter((y) => y === t); if (!hit.length && t.length > 3) hit = cos.filter((y) => y.startsWith(t));
        if (!c) no.push(n + '：名单里没有这个人');
        else if (hit.length !== 1) no.push(n + '：看板里没有「' + x.company + '」这家会社');
        else if (c['派遣会社'] !== '未知' && c['派遣会社'] !== hit[0]) no.push(n + '：已经是' + c['派遣会社'] + '，没有改');
        else ok.push({ name: n, company: hit[0] });
      }
      if (ok.length) { try { await sendCo(ok); run(); } catch (e) { return '没有提交：' + e.message; } }
      return (ok.length ? '已提交 ' + ok.length + ' 人：' + ok.map((x) => x.name + '→' + x.company).join('、') : '没有提交') + (no.length ? '；' + no.join('；') : '');
    },
    actions: (r) => {
      const box = mk('div', null, 'nv-acts'); box.setAttribute('aria-live', 'polite');
      const idle = (msg) => {
        box.replaceChildren();
        if (msg) box.append(mk('span', msg, 'c-bad'));
        if (r['去向']) box.append(...(r['去向来源'] ? [mk('span', r['去向来源'] + '标记', 'nv-sub')] : []), btn('恢复评定', () => ask('')));
        else {
          if (!r['建议'] && r['最新月']) box.append(btn('建议优化', () => { if (openAdv) openAdv(); }));
          box.append(btn('已留用', () => ask('已留用')), btn('已优化', () => ask('已优化')));
        }
      };
      const ask = (st) => askMove(box, r, st, send, idle);
      if (pending()[r['姓名']]) box.append(mk('span', '已提交，约 2 分钟后所有人都能看到', 'nv-sub')); else idle();
      return box;
    },
    // 领导用专用链接打开时：还没有去向的人可以标为「已优化」，自己标的可以撤回；别的一概没有
    canMark: () => !get(K) && !!lead(),
    mark: (r) => {
      const box = mk('div', null, 'nv-acts'); box.setAttribute('aria-live', 'polite');
      const idle = (msg) => {
        box.replaceChildren();
        if (msg) box.append(mk('span', msg, 'c-bad'));
        if (!r['去向']) box.append(btn('标为已优化', () => askMove(box, r, '已优化', sendLead, idle)));
        else if (r['去向来源'] === '领导') box.append(btn('撤回', () => askMove(box, r, '', sendLead, idle)));
      };
      if (pending()[r['姓名']]) box.append(mk('span', '已提交，约 3 分钟后所有人都能看到', 'nv-sub')); else idle();
      return box;
    },
  };
  // 管理页里的「给领导的链接」：贴一次飞书流程的 Webhook 地址，就生成链接并复制好
  const leadPart = (msg) => {
    const part = mk('div'), h = mk('h3', '给领导的链接', 'nv-h'), row = () => { const a = mk('div', null, 'nv-acts'); a.style.justifyContent = 'flex-start'; a.style.marginTop = '12px'; return a; };
    part.style.marginTop = '24px'; part.append(h);
    const redo = (m) => part.replaceWith(leadPart(m));
    if (lead()) {
      const url = location.origin + location.pathname + '#lead=' + lead(), a = row(), note = mk('span', msg || '', 'nv-sub'); note.setAttribute('role', 'status');
      const copy = async () => {
        try { await navigator.clipboard.writeText(url); note.textContent = '已复制，发给领导就行'; }
        catch (e) { const i = mk('input', null, 'dash-select'); i.readOnly = true; i.value = url; i.style.minWidth = '240px'; i.setAttribute('aria-label', '给领导的链接'); note.replaceChildren(i); i.select(); }
      };
      part.append(mk('p', '领导打开这条链接，每个人的卡片右上角会多一个「标为已优化」，别的都改不了。谁拿到这条链接都能点，请只发给领导。', 'nv-sub'));
      a.append(btn('复制链接', copy, true), btn('更换', () => { put(LEAD, null); redo(); }), note); part.append(a);
      if (msg === '') copy();
    } else {
      part.append(mk('p', '打开飞书表格右上角「自动化」里的「领导标记已优化（勿删）」，复制其中的 Webhook 地址，贴到这里。', 'nv-sub'));
      const f = mk('form', null, 'nv-acts'), i = mk('input', null, 'dash-select'), b = mk('button', '生成链接', 'nv-act go'), err = mk('span', '', 'c-bad');
      f.style.justifyContent = 'flex-start'; f.style.marginTop = '12px'; b.type = 'submit'; err.setAttribute('role', 'alert');
      i.type = 'password'; i.autocomplete = 'off'; i.placeholder = '粘贴 Webhook 地址'; i.setAttribute('aria-label', 'Webhook 地址'); i.style.minWidth = '240px'; i.style.minHeight = '40px';
      f.addEventListener('submit', (e) => {
        e.preventDefault(); const m = /^https:\/\/([a-z0-9-]+)\.feishu\.cn\/base\/automation\/webhook\/event\/([A-Za-z0-9_-]+)\/?$/.exec(i.value.trim());
        if (!m || !LEADRE.test(m[1] + '.' + m[2])) { err.textContent = i.value.trim() ? '这不是飞书流程里的 Webhook 地址，请再复制一次' : ''; return; }
        put(LEAD, m[1] + '.' + m[2]); redo('');
      });
      f.append(i, b, err); part.append(f);
    }
    return part;
  };
  const adminPanel = () => {
    const old = document.getElementById('nv-admin'); if (old) old.remove();
    if (!/admin/.test(location.hash)) return;
    const host = document.querySelector('.nv'); if (!host) return;
    const sec = mk('section', null, 'nv-panel'); sec.id = 'nv-admin';
    sec.append(mk('h3', '管理模式', 'nv-h'));
    if (get(K)) {
      sec.append(mk('p', '这个浏览器已经开启。每个人的卡片右上角会有「建议优化」「已留用」「已优化」按钮，别人用普通网址打开看不到按钮，只看得到结果。', 'nv-sub'));
      const a = mk('div', null, 'nv-acts'); a.style.justifyContent = 'flex-start'; a.style.marginTop = '12px';
      a.append(btn('退出管理模式', () => { put(K, null); adminPanel(); run(); })); sec.append(a, leadPart());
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
  // ===== 页面自检：定时看服务器上的最新状态。有新数据自动换成新的；哪个环节停了，顶部会写出来 =====
  let live = STATUS, lastTry = 0;
  const HOUR = 36e5, ago = (t) => (t ? (Date.now() - Date.parse(t)) / HOUR : null);
  const when = (t) => { const d = new Date(Date.parse(t) + 9 * HOUR).toISOString(); return +d.slice(5, 7) + ' 月 ' + +d.slice(8, 10) + ' 日 ' + d.slice(11, 16); };
  // 会让数据变旧或不全的问题，领导也需要知道；快到期之类的提醒只给管理的人看
  const HARD = /^(event|sync|sync-late|sync-lost|sync-odd|wms|wms-old|build|pages)$/;
  const lost = () => { const f = fails(); return Object.keys(f).map((n) => '把' + n + f[n] + '没有保存成功，请再点一次'); };      // 这个浏览器里点过、没有成功的
  const troubles = (all) => {
    const out = (live['问题'] || []).filter((x) => all || HARD.test(x.k)).map((x) => x.t), h = ago(live['最近对账']), k = ago(live['最近核对']), has = (q) => (live['问题'] || []).some((x) => x.k.startsWith(q));
    if (h != null && h > 26 && !has('wms')) out.push('自动更新已经 ' + Math.floor(h) + ' 小时没有运行，作业量停在 ' + when(live['最近对账']));
    if (k != null && k > 26 && !has('sync')) out.push('飞书已经 ' + Math.floor(k) + ' 小时没有送来核对数据，评定可能不全');
    return all ? out.concat(lost()) : out;
  };
  const banner = () => {
    const host = document.querySelector('.nv'); if (!host) return;
    let el = document.getElementById('nv-alert'); const admin = !!get(K), list = troubles(admin), mine = !admin && lead() ? lost() : [];
    const base = [live['最近对账'], live['最近核对']].filter(Boolean).sort()[0];
    // 领导看到的只说明数据截至什么时候，具体原因只给管理的人看
    const key = admin ? list.join('|') : mine.join('|') + (list.length ? 'stale' + base : '');
    if (el && el.dataset.key === key) return;
    if (el) el.remove();
    if (!key) return;
    el = mk('section', null, 'nv-panel nv-alert'); el.id = 'nv-alert'; el.dataset.key = key; el.setAttribute('role', 'alert');
    if (admin || mine.length) {
      const say = admin ? list : mine;
      el.append(mk('h3', '有 ' + say.length + ' 处' + (admin ? '需要处理' : '没有保存成功'), 'nv-h'));
      const ul = mk('ul'); say.forEach((t) => ul.append(mk('li', t))); el.append(ul);
      if (Object.keys(fails()).length) { const a = mk('div', null, 'nv-acts'); a.style.justifyContent = 'flex-start'; a.append(btn('知道了', () => { put(FAIL, null); banner(); })); el.append(a); }
    } else { el.className = 'nv-panel nv-alert soft'; el.append(mk('p', '部分数据可能不是最新' + (base ? '，以下内容截至 ' + when(base) : '') + '。')); }
    host.insertBefore(el, host.children[1] || null);
  };
  const busy = () => { const t = document.activeElement; return !!document.querySelector('.nv-act.go') || (t && /^(INPUT|SELECT|TEXTAREA)$/.test(t.tagName) && t.value && !t.dataset.draw); };
  const KEEP = 'nv-keep', sget = (k) => { try { return sessionStorage.getItem(k); } catch (e) { return null; } }, sput = (k, v) => { try { if (v == null) sessionStorage.removeItem(k); else sessionStorage.setItem(k, v); } catch (e) { /* 忽略 */ } };
  // 换成最新网页：记住正在看的人、筛选和滚动位置；同一个版本只换一次，不会来回刷新
  const renew = (mark) => {
    if (sget('nv-renewed') === mark || busy()) return;
    sput('nv-renewed', mark); if (sget('nv-renewed') !== mark) return;
    sput(KEEP, JSON.stringify({ p: P, y: window.scrollY }));
    location.replace(location.pathname + '?v=' + encodeURIComponent(mark) + location.hash);
  };
  const restore = () => {
    let k = null; try { k = JSON.parse(sget(KEEP) || 'null'); } catch (e) { /* 忽略 */ }
    sput(KEEP, null);
    if (k && k.p) { window.dash.setParams(k.p); window.scrollTo(0, k.y || 0); }
  };
  const look = async () => {
    const wait = Object.values(pending()).concat(Object.values(pendCo()), Object.values(pendAdv())).filter(late);
    if (wait.length) renew('c' + Math.max(...wait.map((x) => x.at)));
    if (Date.now() - lastTry < 24e4 || !/^http/.test(location.protocol)) return banner();
    lastTry = Date.now();
    try {
      const r = await fetch('status.json?t=' + Date.now(), { cache: 'no-store' });
      if (r.ok) { const s = await r.json(); if (s && s['更新'] && s['更新'] >= live['更新']) live = s; }
    } catch (e) { /* 断网时用手上这一份判断 */ }
    banner();
    if (live['版本'] && live['版本'] !== STATUS['版本'] && live['更新'] > STATUS['更新']) renew(live['版本']);
  };
  after = () => { banner(); };
  document.addEventListener('visibilitychange', () => { if (!document.hidden) look(); });
  window.addEventListener('online', () => { lastTry = 0; look(); });
  window.addEventListener('hashchange', () => { if (takeLead()) run(); adminPanel(); });
  document.addEventListener('DOMContentLoaded', () => { adminPanel(); restore(); look(); setInterval(look, 6e4); });
  window.__runDraws = run;
  let t; window.addEventListener('resize', () => { clearTimeout(t); t = setTimeout(run, 150); });
})();

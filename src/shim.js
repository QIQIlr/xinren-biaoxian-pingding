(function(){
  const STATUS = __STATUS__;
  const RAW = __RAW__;
  window.NV_STATUS = STATUS;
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
  const get = (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } };
  const put = (k, v) => { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) { /* 浏览器不允许保存时忽略 */ } };
  const jst = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
  const pending = () => { try { return JSON.parse(get(PEND) || '{}') || {}; } catch (e) { return {}; } };
  const pendCo = () => { try { return JSON.parse(get(PENDCO) || '{}') || {}; } catch (e) { return {}; } };
  const pendAdv = () => { try { return JSON.parse(get(PENDADV) || '{}') || {}; } catch (e) { return {}; } };
  // 写到一半的建议理由：换去看别人、没有保存成功时都不会丢，下次点开还在
  const drafts = () => { try { return JSON.parse(get(DRAFT) || '{}') || {}; } catch (e) { return {}; } };
  const draft = (n, t) => { const d = drafts(); if (t) d[n] = t; else delete d[n]; put(DRAFT, Object.keys(d).length ? JSON.stringify(d) : null); };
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
    const rows = basePeople.map((x) => { seen.add(x['姓名']); const q = p[x['姓名']]; return q ? Object.assign({}, x, { 状态: q.status || null, 状态日期: q.date || null }, q.status === '已留用' ? { 建议: null, 建议理由: null, 建议日期: null } : null) : x; });
    for (const n in p) if (!seen.has(n)) rows.push({ 姓名: n, 状态: p[n].status || null, 状态日期: p[n].date || null });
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
  const latest = () => (data('cards').data || []).filter((c) => c['最新月']);
  const coName = (t) => String(t || '').trim().replace(/^[A-Za-z0-9]+_/, '');      // VUP_バリューアップ → バリューアップ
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
    // 不用小助手、由 Claude 代查时，用这两个入口写进来。missing 列出还缺的人；
    // fill 收查到的结果，会社名照登记表原样传就行（VUP_ 这类前缀、显示不全的省略号都认得）。已经填好的不会被改掉
    missing: () => latest().filter((c) => c['派遣会社'] === '未知').map((c) => c['姓名']),
    fill: async (list) => {
      const cos = src.companies.data.map((x) => x['名称']), cards = latest(), ok = [], no = [];
      for (const x of Array.isArray(list) ? list : []) {
        const n = String(x.name || '').replace(/\s+/g, ''), c = cards.find((y) => y['姓名'] === n), t = coName(x.company).replace(/\s*(…|\.{2,})$/, '');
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
        if (r['去向']) box.append(btn('恢复评定', () => ask('')));
        else {
          if (!r['建议'] && r['最新月']) box.append(btn('建议优化', () => { if (openAdv) openAdv(); }));
          box.append(btn('已留用', () => ask('已留用')), btn('已优化', () => ask('已优化')));
        }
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
      sec.append(mk('p', '这个浏览器已经开启。页面右上角有两个同步按钮，每个人的卡片右上角有「建议优化」「已留用」「已优化」按钮。领导打开看不到按钮，只看得到结果。', 'nv-sub'));
      const a = mk('div', null, 'nv-acts'); a.style.justifyContent = 'flex-start'; a.style.marginTop = '12px';
      a.append(btn('退出管理模式', () => { put(K, null); adminPanel(); setup(false); run(); })); sec.append(a);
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
  const troubles = (all) => {
    const out = (live['问题'] || []).filter((x) => all || HARD.test(x.k)).map((x) => x.t), h = ago(live['最近对账']), k = ago(live['最近核对']), has = (q) => (live['问题'] || []).some((x) => x.k.startsWith(q));
    if (h != null && h > 26 && !has('wms')) out.push('自动更新已经 ' + Math.floor(h) + ' 小时没有运行，作业量停在 ' + when(live['最近对账']));
    if (k != null && k > 26 && !has('sync')) out.push('飞书已经 ' + Math.floor(k) + ' 小时没有送来核对数据，评定可能不全');
    const f = all ? fails() : {}; for (const n in f) out.push('把' + n + f[n] + '没有保存成功，请再点一次');
    return out;
  };
  const banner = () => {
    const host = document.querySelector('.nv'); if (!host) return;
    let el = document.getElementById('nv-alert'); const list = troubles(!!get(K));
    const base = [live['最近对账'], live['最近核对']].filter(Boolean).sort()[0];
    // 领导看到的只说明数据截至什么时候，具体原因只给管理的人看
    const key = get(K) ? list.join('|') : list.length ? 'stale' + base : '';
    if (el && el.dataset.key === key) return;
    if (el) el.remove();
    if (!key) return;
    el = mk('section', null, 'nv-panel nv-alert'); el.id = 'nv-alert'; el.dataset.key = key; el.setAttribute('role', 'alert');
    if (get(K)) {
      el.append(mk('h3', '有 ' + list.length + ' 处需要处理', 'nv-h'));
      const ul = mk('ul'); list.forEach((t) => ul.append(mk('li', t))); el.append(ul);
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
  // ===== 右上角的两个同步按钮（只有管理模式能看到）=====
  const WAIT = 'nv-wms', DONE = 'nv-wms-ok', LINK = 'nv-co-link', HELPER = 1, ISBASE = /^https:\/\/[a-z0-9-]+\.feishu\.cn\/base\/[A-Za-z0-9]+\?(.*&)?table=/;
  // 网址后面带 #colink=登记表网址 打开一次，就把登记表的网址存进这个浏览器，省得手动粘贴；没有密钥的浏览器不存
  const takeLink = () => {
    const m = /^#colink=(.+)$/.exec(location.hash); if (!m) return;
    let v = ''; try { v = decodeURIComponent(m[1]); } catch (e) { /* 网址不完整，不存 */ }
    history.replaceState(null, '', location.pathname + location.search);
    if (!get(K) || !ISBASE.test(v)) return;
    put(LINK, v); if (helper() < HELPER) setup(true);
  };
  const latestStatus = async () => { try { const r = await fetch('status.json?t=' + Date.now(), { cache: 'no-store' }); return r.ok ? await r.json() : null; } catch (e) { return null; } };
  const wmsBad = (s) => (s['问题'] || []).find((x) => x.k === 'wms') || {};
  const mdhm = (t) => +t.slice(5, 7) + '/' + +t.slice(8, 10) + (t.length > 10 ? ' ' + t.slice(11, 16) : '');
  const wmsTo = (s) => (s['WMS截至'] || s['WMS数据到'] ? 'WMS 数据到 ' + mdhm(s['WMS截至'] || s['WMS数据到']) : '');
  const waiting = () => { try { return JSON.parse(get(WAIT) || 'null'); } catch (e) { return null; } };
  let ui = null, timer = 0;
  const say = (el, text, cls) => { el.textContent = text; el.className = 'nv-sub' + (cls ? ' ' + cls : ''); };
  const lock = (b, on, text) => { b.disabled = on; b.textContent = on ? text + '…' : text; };
  const CO = '同步派遣会社', WMS = '同步WMS作业数据';
  const tools = () => {
    const host = document.getElementById('nv-tools'); if (!host) return;
    if (!get(K)) { host.replaceChildren(); ui = null; clearInterval(timer); return; }
    if (!ui) {
      const row = mk('div', null, 'nv-acts'); ui = { co: btn(CO, syncCo), wms: btn(WMS, syncWms), coSay: mk('p', '', 'nv-sub'), wmsSay: mk('p', '', 'nv-sub') };
      ui.coSay.setAttribute('role', 'status'); ui.wmsSay.setAttribute('role', 'status');
      row.append(ui.co, ui.wms); host.replaceChildren(row, ui.coSay, ui.wmsSay);
      const ok = sget(DONE); sput(DONE, null);
      say(ui.wmsSay, (ok && ok === STATUS['手动对账'] ? '已同步，' : '') + wmsTo(STATUS), ok ? 'c-ok' : '');
      if (waiting()) watchWms();
    }
    if (!ui.coSay.textContent || ui.coSay.dataset.idle) { const n = window.NV_HOST.missing().length; say(ui.coSay, n ? '有 ' + n + ' 个人没有派遣会社' : ''); ui.coSay.dataset.idle = '1'; }
  };
  const tellCo = (text, cls) => { delete ui.coSay.dataset.idle; say(ui.coSay, text, cls); };
  // ---- 同步 WMS：请后台马上去取，取完网页自动换成新的 ----
  const syncWms = async () => {
    lock(ui.wms, true, WMS); say(ui.wmsSay, '');
    const s = (await latestStatus()) || live;       // 先记下现在的样子，等它变了就是做完了（不比较时间，电脑时钟不准也没关系）
    try { await post('wms-sync', {}); } catch (e) { lock(ui.wms, false, WMS); return say(ui.wmsSay, e.message, 'c-bad'); }
    put(WAIT, JSON.stringify({ at: Date.now(), was: s['手动对账'] || '', bad: wmsBad(s).last || '' })); watchWms();
  };
  const endWms = (text, cls) => { clearInterval(timer); timer = 0; put(WAIT, null); if (ui) { lock(ui.wms, false, WMS); say(ui.wmsSay, text, cls); } };
  const checkWms = async () => {
    const w = waiting(); if (!w) return endWms(wmsTo(live));
    const s = await latestStatus();
    if (s && (s['手动对账'] || '') !== w.was) {
      live = s; const same = s['版本'] === STATUS['版本'];
      endWms(same ? '已同步，没有新的变化。' + wmsTo(s) : '已同步，正在换成新的…', 'c-ok');
      if (!same) { sput(DONE, s['手动对账']); renew(s['版本']); setTimeout(() => { if (ui) say(ui.wmsSay, '已同步，' + wmsTo(s) + '。刷新一下网页就能看到', 'c-ok'); }, 5000); }      // 正在填东西时不会自动刷新
    } else if (s && (wmsBad(s).last || '') !== w.bad && wmsBad(s).last) { live = s; endWms('没有同步成功：' + wmsBad(s).t.replace(/^[^：]*：/, ''), 'c-bad'); banner(); }
    else if (Date.now() - w.at > 15 * 6e4) endWms('等了 15 分钟还没有结果，请过一会儿再点一次', 'c-bad');
  };
  const watchWms = () => {
    lock(ui.wms, true, WMS); say(ui.wmsSay, '正在从 WMS 取最新的数据，大约 3 分钟，好了会自动换成新的');
    clearInterval(timer); timer = setInterval(checkWms, 1e4); checkWms();
  };
  // ---- 同步派遣会社：登记表要用本人的飞书登录才能看，网页读不到，交给装在浏览器里的小助手（helper/）去读 ----
  const helper = () => +(document.documentElement.dataset.nvHelper || 0);
  const askHelper = (msg) => new Promise((ok) => {
    const id = Math.random().toString(36).slice(2), done = (x) => { clearTimeout(t); window.removeEventListener('message', on); ok(x); };
    const on = (e) => { if (e.source === window && e.data && e.data.from === 'nv-helper' && e.data.id === id) done(e.data); };
    const t = setTimeout(() => done({ error: 'slow' }), 6e4);
    window.addEventListener('message', on); window.postMessage(Object.assign({ to: 'nv-helper', id }, msg), location.origin);
  });
  const WHY = {
    login: '飞书还没有登录。请在刚打开的页面里登录飞书，再点一次', net: '网络连不上飞书，请稍后再试', slow: '小助手没有回应，请刷新网页再试一次',
    deny: '打不开登记表，可能是表换了新的，或者没有阅读权限', link: '登记表的链接不对', changed: '登记表的格式变了，读不出来。请把这句话发给 Claude',
  };
  const syncCo = async () => {
    if (helper() < HELPER || !get(LINK)) return setup(true);
    setup(false); lock(ui.co, true, CO); tellCo('正在登记表里查…');
    const now = latest().filter((c) => !c['去向'] || c['派遣会社'] === '未知'), miss = now.filter((c) => c['派遣会社'] === '未知').map((c) => c['姓名']);
    const r = await askHelper({ link: get(LINK), names: now.map((c) => c['姓名']), known: latest().map((c) => c['姓名']) });
    lock(ui.co, false, CO);
    if (r.error) { tellCo(WHY[r.error] || '没有查成功，请再点一次', 'c-bad'); if (r.error === 'deny' || r.error === 'link') setup(true, true); return; }
    const cos = src.companies.data.map((x) => x['名称']), got = new Map((r.list || []).map((x) => [x.name, x])), put1 = [], out = [], bad = [];
    for (const n of miss) {
      const x = got.get(n) || {}, co = coName(x.company);
      if (co) put1.push(Object.assign({ name: n, company: co }, cos.includes(co) ? null : { new: true }));
      else if (x.many) bad.push(n + '：登记表里有 ' + x.many.map(coName).join('、') + '，请在卡片上选');
      else if (x.place && x.maybe && (now.find((c) => c['姓名'] === n) || {})['仓库'] === '松户仓库' && x.place.split('、').every((p) => p.includes('松户'))) { const c2 = coName(x.maybe); put1.push(Object.assign({ name: n, company: c2 }, cos.includes(c2) ? null : { new: true })); }      // 松户仓库的人，登记在松户就是对的
      else if (x.place) bad.push(n + '：登记表里的工作地是' + x.place + '（' + coName(x.maybe) + '），不确定是不是同一个人，请在卡片上选');
      else bad.push(n + '：登记表里没有' + ((x.like || []).length ? '，有名字很像的 ' + x.like.map((y) => y.name + '（' + coName(y.company) + '）').join('、') : ''));
    }
    for (const c of now) { const x = got.get(c['姓名']); if (c['派遣会社'] !== '未知' && x && x.company && coName(x.company) !== c['派遣会社']) bad.push(c['姓名'] + '：看板是' + c['派遣会社'] + '，登记表是' + coName(x.company)); }
    if (put1.length) {
      try { await sendCo(put1); run(); out.push('已写入 ' + put1.length + ' 人：' + put1.map((x) => x.name + ' ' + x.company).join('、') + '。约 2 分钟后所有人都能看到'); }
      catch (e) { return tellCo('查到了，但没有写进去：' + e.message, 'c-bad'); }
    }
    if (!put1.length && !bad.length) out.push('每个人都有派遣会社，和登记表一致');
    tellCo(out.concat(bad).join('；'), bad.length ? '' : 'c-ok');
  };
  // 第一次用：装小助手、填登记表链接。link 为真时只改链接
  const setup = (show, link) => {
    const old = document.getElementById('nv-helper'); if (old) old.remove();
    const host = document.querySelector('.nv'); if (!show || !host) return;
    const sec = mk('section', null, 'nv-panel nv-enter'), acts = () => { const a = mk('div', null, 'nv-acts'); a.style.justifyContent = 'flex-start'; a.style.marginTop = '12px'; return a; }; sec.id = 'nv-helper';
    if (/Android|iPhone|iPad|Mobile/i.test(navigator.userAgent)) {
      const a = acts(); a.append(btn('知道了', () => setup(false)));
      sec.append(mk('h3', '请在电脑上点', 'nv-h'), mk('p', '查登记表要用装在电脑 Chrome 里的小助手，手机上查不了。', 'nv-sub'), a);
    } else if (helper() < HELPER && !link) {
      sec.append(mk('h3', helper() ? '小助手有新版本，请重新装一次' : '先装一个小助手，只要装一次', 'nv-h'), mk('p', '派遣会社在飞书的登记表里，要用你的飞书登录才能看，网页自己读不到。小助手只读姓名、派遣公司和工作地，不会改登记表。', 'nv-sub'));
      const ol = mk('ol', null, 'nv-steps'), li = (...x) => { const e = mk('li'); e.append(...x); ol.append(e); };
      const dl = mk('a', '下载小助手', 'nv-act go'); dl.href = 'helper.zip'; dl.download = '看板同步助手.zip';
      const cp = btn('复制', async () => { try { await navigator.clipboard.writeText('chrome://extensions'); cp.textContent = '已复制'; } catch (e) { cp.textContent = '请手动输入'; } });
      li('点 ', dl, '，下载好以后右键「全部解压」，放在一个以后不会删的地方');
      li('在浏览器地址栏输入 ', mk('code', 'chrome://extensions'), cp, '，打开右上角的「开发者模式」');
      li('点左上角「加载未打包的扩展程序」，选刚才解压出来的文件夹');
      li('回到这一页刷新，再点一次「' + CO + '」');
      const a = acts(); a.append(btn('收起', () => setup(false))); sec.append(ol, a);
    } else {
      sec.append(mk('h3', '登记表的链接', 'nv-h'), mk('p', '打开飞书里的到岗登记表，复制地址栏里的整条网址，贴到这里。只保存在这个浏览器里。', 'nv-sub'));
      const f = mk('form', null, 'nv-acts'), i = mk('input', null, 'dash-select'), b = mk('button', '保存', 'nv-act go'), err = mk('span', '', 'c-bad'); b.type = 'submit'; err.setAttribute('role', 'alert');
      f.style.justifyContent = 'flex-start'; f.style.marginTop = '12px'; i.type = 'url'; i.placeholder = 'https://….feishu.cn/base/…'; i.setAttribute('aria-label', '登记表的链接'); i.style.minWidth = '280px'; i.style.minHeight = '40px';
      f.addEventListener('submit', (e) => {
        e.preventDefault(); const v = i.value.trim();
        if (!ISBASE.test(v)) { err.textContent = '这不像登记表的网址，要在飞书里打开那张表以后再复制'; return; }
        put(LINK, v); setup(false); syncCo();
      });
      f.append(i, b, btn('取消', () => setup(false)), err); sec.append(f); requestAnimationFrame(() => i.focus());
    }
    host.insertBefore(sec, host.children[1] || null);
  };
  after = () => { banner(); tools(); };
  document.addEventListener('visibilitychange', () => { if (!document.hidden) look(); });
  window.addEventListener('online', () => { lastTry = 0; look(); });
  window.addEventListener('hashchange', () => { takeLink(); adminPanel(); });
  document.addEventListener('DOMContentLoaded', () => { takeLink(); adminPanel(); restore(); look(); setInterval(look, 6e4); });
  window.__runDraws = run;
  let t; window.addEventListener('resize', () => { clearTimeout(t); t = setTimeout(run, 150); });
})();

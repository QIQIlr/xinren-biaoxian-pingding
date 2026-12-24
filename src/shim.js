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
      sec.append(mk('p', '这个浏览器已经开启。每个人的卡片右上角会有「建议优化」「已留用」「已优化」按钮，领导打开看不到按钮，只看得到结果。', 'nv-sub'));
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
  // ===== 批量填派遣会社：从到岗登记表复制「姓名～派遣公司」粘贴进来，只取名单里未知的人，其他内容不保存也不上传 =====
  const TT = '丟並乾亂亞佈佔併來侖侶侷係俠俬倆倉個們倖倫偉側偵偽傑傘備傢傭傳債傷傾僅僑僕僞僥僱價儀儁億儈儉儘償優儲兇兌兒內兩冊冪凈凍凜凱別刪則剋剎剛剝剮創剷劃劇劉劊劍劑勁動務勛勝勞勢勳勵勸勻匯區協卹卻卽厠厤厭厲參叄叢吳吶呂員唸問啓啞啟喚喪喫喬單喲嗆嗎嗚嘆嘔嘗嘩嘯噁噓噴噸噹嚇嚐嚙嚥嚨嚮嚴囂囌囑囪國圍園圓圖團垻埰執堅堯報場塊塗塢塵塹墊墜墮墰墳墻墾壇壓壘壜壞壟壩壯壺壽夠夢夥夾奧奪奬奮妝姦娛婁婦婭媽嬌嬰嬸孃孫學孿宮寀寢實寧審寫寬寵寶將專尋對導屆屍屜屢層屬岡峯島峽崑崗崙崢嵐嵗嶄嶸嶺嶼嶽巋巒巖帥師帳帶幀幟幣幫幹幾庫廁廂廄廈廕廚廟廠廢廣廬廳弔張強彆彈彌彎彔彙彥彫彿後徑從復徵徹恆恥悅悶悽惡惱愛慄態慘慚慣慫慮慶慼慾憂憊憐憑憚憤憫憲憶懇應懞懲懶懷懸懼懾戀戰戲戶拋挾捨捱捲掃掄掙掛採揀揚換揮損搖搗搶摟摯摳摺摻撈撐撓撣撥撫撲撻撾撿擁擄擇擊擋擔據擠擣擬擯擰擱擲擴擺擻擾攆攏攔攙攜攝攢攣攤攪攬敎敗敘敵數斂斃斬斷於旂旣昇時晉晝暈暢暫曄曆曉曏曠曬書會朮東枴柵柺査桿條棄棊棗棟棧棲楊楓業極榘榦榮構槍槓槳樁樂樑樓標樞樣樸樹橋機橢橫檔檢檯檸檻櫃櫥櫻欄權欽歎歐歡歲歷歸殘殭殲殺殻殼毀毆氈氣氫氾汎汙決沒沖況泝洩洶涼淒淚淨淩淪淵淺渙減渦測渾湊湧湯準溝溫溼滄滅滌滙滬滯滲滷滾滿漁漚漢漣漬漲漸漿潑潔潛潤潰澀澆澇澗澤澱濁濃濕濘濛濟濤濫濰濱濺濾瀉瀋瀕瀝瀰瀾灑灕灘灣灤災為烏烴無煉煒煙煥煩熒熱熾燁燈燒燙營燦燬燭燴燻燼爍爐爛爭爲爺爾牀牆牽犢犧狀狹狽猙猶獃獄獅獎獨獰獲獵獸獺獻現琱琺瑣瑤瑩瑪環璿瓊甕產産甦甯畝畢畫異畵當疇疊痙痠瘋瘍瘓瘡瘧療癒癟癡癢癥癬癰癱發皁皚皺盃盜盞盡監盤盧盪眞眾睏睜瞞矇矚矯硃硯碩確碼磚礆礎礙礦礫礬祕祿禍禦禮禱禿稅稈稜種稱穀積穎穢穩穫窩窪窮窯窺竄竅竈竊竪競筆筍箇箋節範築篩簍簑簡簽簾籃籌籠籤籬籮籲粵糞糧糰糾紀約紅紉紋納紐純紗紙級紛紡紮細紳紹終絃組絆結絕絛絞絡絢給絨統絲絶絹綁綉綏綑經綜綠綢綫維綱網綳綴綵綸綻綽綿緊緑緒緘線緝緞締緣編緩緬緯練緻縛縣縧縫縮縱縴縷總績繃織繕繞繡繩繪繫繭繳繹繼續纍纏纓纔纖纜缽罈罎罰罵罷羅羣羨義習翫翹聖聞聯聰聲聳聶職聽聾肅脅脈脣脩脫脹腎腦腫腳腸膚膠膩膽膿臉臍臘臟臥臨臺與興舉舊舘艙艦艱艷茲荊莊莖莢華菸萊萬葉葦葯葷蒐蒼蓆蓋蓮蔔蔘蔣蔥蔭蕓蕩蕪蕭薊薑薔薦薩薹藍藝藥藴藹蘆蘇蘊蘋蘭蘿處虛虜號虧蛻蝕蝦蝨蝸螞螢蟄蟬蟲蟻蠅蠍蠟蠱蠶蠻衆衊術衕衚衛衝裏補裝裡製複褲襖襪襬襯襲覈見規覓視親覺覽觀觸訂訃計訊討訓訖託記訛訝訟訣訪設許訴診註証詐評詛詞詠詢詣試詩詫詭話該詳誅誇誌認誕誘語誠誡誣誤誦誨說説誰課誹誼調諄談請諒論諜諧諮諱諷諸諺諾謀謂謄謅謊謎謗謙講謝謠謡謬謹謾譁證譏識譚譜譟譭譯議譴護譽讀變讒讓讕讚豈豎豐豔豬貓貝貞負財貢貧貨販貪貫責貯貳貴貶買貸費貼貿賀賂賃賄資賈賊賒賓賜賞賠賢賣賤賦質賬賭賴賺購賽贅贈贊贍贏贓贖贛贜趕趙趨跡踐踰踴蹟蹤躊躍躥軀車軋軌軍軒軟軸較載輓輔輕輛輝輥輩輪輯輸輻輾輿轄轅轉轍轎轟辦辭辮辯農迴這連週進遊運過達違遙遜遞遠遡適遲遷選遺遼邁還邊邏郵鄉鄒鄔鄖鄧鄭鄰鄲醖醜醞醣醫醬釀釁釋釐釘針釣釦釩釺鈅鈉鈍鈎鈔鈕鈞鈡鈣鈴鈺鈾鉀鉅鉆鉑鉗鉚鉛鉢鉤鉸鉻銀銅銑銘銜銥銳銷銹銻鋁鋅鋇鋒鋤鋪鋭鋸鋼錄錐錘錠錢錦錨錫錯録錳錶鍁鍊鍋鍍鍘鍛鍬鍵鍺鍼鍾鎂鎊鎌鎖鎚鎢鎬鎭鎮鎳鏇鏈鏟鏡鏽鐐鐘鐮鐳鐵鑄鑑鑒鑰鑲鑷鑼鑽鑿長門閃閆閉開閏閑閒間閘閡閣閤閥閨閩閱閲閹閻闆闇闊闌闖關闡闢陝陞陣陰陳陸陽隊階隕際隨險隱隴隸隻雖雙雛雜雞離難雲電霑霧靈靜鞏鞦韆韋韌韓韻響頁頂頃項順須頌預頑頒頓頗領頤頭頰頸頹頻頽顆題額顏顔願顛類顧顫顯顱顴風颱颳飄飛飢飯飲飼飽飾餃餅養餌餒餓餘餞餡館餬餵餾饅饋饑饒饞馬馭馮馱馳馴駁駐駒駕駛駝駡駭駱駿騁騎騙騰騷騾驅驍驕驗驚驟驢骯髒體髮鬆鬍鬚鬥鬧鬨鬱魚魯鮑鮮鯉鯨鰓鱉鱗鳥鳳鳴鴉鴕鴛鴦鴨鴻鴿鵑鵝鵬鵰鵲鶴鷄鷗鷹鹵鹹鹼鹽麗麥麪麫麯麴麵麼麽黃點黨黴鼕齊齋齒齡齣齧齲龍龐龔龜艶沢桜辺浜斎斉竜広恵関黒徳増栄気帰鶏豊氷戸暁勲剣倹検顕県厳実渋縄粋瀬聡総蔵単団弾鉄伝転闘読売発髪抜変満黙薬訳揺様頼覧両猟涙塁霊齢歴楽毎巣穂亜児呉応価絵拡覚巻寛歓観戯拠挙郷尭駆薫渓経蛍軽継権圏鉱砕済剤雑賛釈収従獣処焼奨乗浄畳譲醸図酔摂専戦銭繊捜挿荘曽騒続対帯滝択遅鋳庁聴稲悩脳覇廃拝歩隣逹髙﨑濵邉靑淸晧硏', SS = '丢并干乱亚布占并来仑侣局系侠私俩仓个们幸伦伟侧侦伪杰伞备家佣传债伤倾仅侨仆伪侥雇价仪俊亿侩俭尽偿优储凶兑儿内两册幂净冻凛凯别删则克刹刚剥剐创铲划剧刘刽剑剂劲动务勋胜劳势勋励劝匀汇区协恤却即厕历厌厉参叁丛吴呐吕员念问启哑启唤丧吃乔单哟呛吗呜叹呕尝哗啸恶嘘喷吨当吓尝啮咽咙向严嚣苏嘱囱国围园圆图团坝采执坚尧报场块涂坞尘堑垫坠堕坛坟墙垦坛压垒坛坏垄坝壮壶寿够梦伙夹奥夺奖奋妆奸娱娄妇娅妈娇婴婶娘孙学孪宫采寝实宁审写宽宠宝将专寻对导届尸屉屡层属冈峰岛峡昆岗仑峥岚岁崭嵘岭屿岳岿峦岩帅师帐带帧帜币帮干几库厕厢厩厦荫厨庙厂废广庐厅吊张强别弹弥弯录汇彦雕佛后径从复征彻恒耻悦闷凄恶恼爱栗态惨惭惯怂虑庆戚欲忧惫怜凭惮愤悯宪忆恳应蒙惩懒怀悬惧慑恋战戏户抛挟舍挨卷扫抡挣挂采拣扬换挥损摇捣抢搂挚抠折掺捞撑挠掸拨抚扑挞挝捡拥掳择击挡担据挤捣拟摈拧搁掷扩摆擞扰撵拢拦搀携摄攒挛摊搅揽教败叙敌数敛毙斩断于旗既升时晋昼晕畅暂晔历晓向旷晒书会术东拐栅拐查杆条弃棋枣栋栈栖杨枫业极矩干荣构枪杠桨桩乐梁楼标枢样朴树桥机椭横档检台柠槛柜橱樱栏权钦叹欧欢岁历归残僵歼杀壳壳毁殴毡气氢泛泛污决没冲况溯泄汹凉凄泪净凌沦渊浅涣减涡测浑凑涌汤准沟温湿沧灭涤汇沪滞渗卤滚满渔沤汉涟渍涨渐浆泼洁潜润溃涩浇涝涧泽淀浊浓湿泞蒙济涛滥潍滨溅滤泻沈濒沥弥澜洒漓滩湾滦灾为乌烃无炼炜烟焕烦荧热炽烨灯烧烫营灿毁烛烩熏烬烁炉烂争为爷尔床墙牵犊牺状狭狈狰犹呆狱狮奖独狞获猎兽獭献现雕珐琐瑶莹玛环璇琼瓮产产苏宁亩毕画异画当畴叠痉酸疯疡痪疮疟疗愈瘪痴痒症癣痈瘫发皂皑皱杯盗盏尽监盘卢荡真众困睁瞒蒙瞩矫朱砚硕确码砖硷础碍矿砾矾秘禄祸御礼祷秃税秆棱种称谷积颖秽稳获窝洼穷窑窥窜窍灶窃竖竞笔笋个笺节范筑筛篓蓑简签帘篮筹笼签篱箩吁粤粪粮团纠纪约红纫纹纳纽纯纱纸级纷纺扎细绅绍终弦组绊结绝绦绞络绚给绒统丝绝绢绑绣绥捆经综绿绸线维纲网绷缀彩纶绽绰绵紧绿绪缄线缉缎缔缘编缓缅纬练致缚县绦缝缩纵纤缕总绩绷织缮绕绣绳绘系茧缴绎继续累缠缨才纤缆钵坛坛罚骂罢罗群羡义习玩翘圣闻联聪声耸聂职听聋肃胁脉唇修脱胀肾脑肿脚肠肤胶腻胆脓脸脐腊脏卧临台与兴举旧馆舱舰艰艳兹荆庄茎荚华烟莱万叶苇药荤搜苍席盖莲卜参蒋葱荫芸荡芜萧蓟姜蔷荐萨苔蓝艺药蕴蔼芦苏蕴苹兰萝处虚虏号亏蜕蚀虾虱蜗蚂萤蛰蝉虫蚁蝇蝎蜡蛊蚕蛮众蔑术同胡卫冲里补装里制复裤袄袜摆衬袭核见规觅视亲觉览观触订讣计讯讨训讫托记讹讶讼诀访设许诉诊注证诈评诅词咏询诣试诗诧诡话该详诛夸志认诞诱语诚诫诬误诵诲说说谁课诽谊调谆谈请谅论谍谐咨讳讽诸谚诺谋谓誊诌谎谜谤谦讲谢谣谣谬谨谩哗证讥识谭谱噪毁译议谴护誉读变谗让谰赞岂竖丰艳猪猫贝贞负财贡贫货贩贪贯责贮贰贵贬买贷费贴贸贺赂赁贿资贾贼赊宾赐赏赔贤卖贱赋质账赌赖赚购赛赘赠赞赡赢赃赎赣赃赶赵趋迹践逾踊迹踪踌跃蹿躯车轧轨军轩软轴较载挽辅轻辆辉辊辈轮辑输辐辗舆辖辕转辙轿轰办辞辫辩农回这连周进游运过达违遥逊递远溯适迟迁选遗辽迈还边逻邮乡邹邬郧邓郑邻郸酝丑酝糖医酱酿衅释厘钉针钓扣钒钎钥钠钝钩钞钮钧钟钙铃钰铀钾巨钻铂钳铆铅钵钩铰铬银铜铣铭衔铱锐销锈锑铝锌钡锋锄铺锐锯钢录锥锤锭钱锦锚锡错录锰表锨炼锅镀铡锻锹键锗针钟镁镑镰锁锤钨镐镇镇镍旋链铲镜锈镣钟镰镭铁铸鉴鉴钥镶镊锣钻凿长门闪闫闭开闰闲闲间闸阂阁合阀闺闽阅阅阉阎板暗阔阑闯关阐辟陕升阵阴陈陆阳队阶陨际随险隐陇隶只虽双雏杂鸡离难云电沾雾灵静巩秋千韦韧韩韵响页顶顷项顺须颂预顽颁顿颇领颐头颊颈颓频颓颗题额颜颜愿颠类顾颤显颅颧风台刮飘飞饥饭饮饲饱饰饺饼养饵馁饿余饯馅馆糊喂馏馒馈饥饶馋马驭冯驮驰驯驳驻驹驾驶驼骂骇骆骏骋骑骗腾骚骡驱骁骄验惊骤驴肮脏体发松胡须斗闹哄郁鱼鲁鲍鲜鲤鲸鳃鳖鳞鸟凤鸣鸦鸵鸳鸯鸭鸿鸽鹃鹅鹏雕鹊鹤鸡鸥鹰卤咸碱盐丽麦面面曲曲面么么黄点党霉冬齐斋齿龄出啮龋龙庞龚龟艳泽樱边滨斋齐龙广惠关黑德增荣气归鸡丰冰户晓勋剑俭检显县严实涩绳粹濑聪总藏单团弹铁传转斗读卖发发拔变满默药译摇样赖览两猎泪垒灵龄历乐每巢穗亚儿吴应价绘扩觉卷宽欢观戏据举乡尧驱薰溪经萤轻继权圈矿碎济剂杂赞释收从兽处烧奖乘净叠让酿图醉摄专战钱纤搜插庄曾骚续对带泷择迟铸厅听稻恼脑霸废拜步邻达高崎滨边青清皓研';
  const plain = (v) => [...String(v == null ? '' : v).replace(/[\s\u3000"]/g, '')].map((c) => { const i = TT.indexOf(c); return i < 0 ? c : SS[i]; }).join('');
  // 名字后面括号里的罗马字不算：「辉雄(NGUYEN HUY HUNG)」=「辉雄」
  const plainN = (v) => { const a = plain(v), b = a.replace(/[（(][^）)]*[）)]?/g, ''); return b || a; };
  const unknownCo = () => (data('cards').data || []).filter((c) => c['最新月'] && c['派遣会社'] === '未知').map((c) => c['姓名']);
  // 表格复制出来的文字：制表符分列；格子里有换行时会用引号包起来
  const tsv = (t) => {
    const rows = []; let row = [], f = '', q = false; t = String(t).replace(/\r\n?/g, '\n');
    for (let i = 0; i < t.length; i++) {
      const c = t[i];
      if (q) { if (c === '"') { if (t[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
      else if (c === '"' && f === '') q = true;
      else if (c === '\t') { row.push(f); f = ''; }
      else if (c === '\n') { row.push(f); rows.push(row); row = []; f = ''; }
      else f += c;
    }
    row.push(f); rows.push(row); return rows;
  };
  const matchCo = (text, names) => {
    const cos = src.companies.data.map((x) => x['名称']), key = new Map(cos.map((c) => [plain(c), c])), want = new Map(names.map((n) => [plainN(n), n])), hit = new Map(), odd = new Set();
    const rows = tsv(text), first = rows.some((c) => want.has(plainN(c[0])));   // 名字一般在第一列；选的范围不是从名字开始时才看别的列
    for (const cells of rows) {
      const at = first ? (want.has(plainN(cells[0])) ? 0 : -1) : cells.findIndex((c) => want.has(plainN(c)));
      if (at < 0) continue;
      const n = want.get(plainN(cells[at]));
      const co = cells.map((c) => key.get(plain(c).replace(/^[A-Za-z0-9]+_/, ''))).find(Boolean);
      if (co) hit.set(n, (hit.get(n) || new Set()).add(co)); else cells.filter((c) => /^\s*[A-Z]{2,5}_/.test(c)).forEach((c) => odd.add(n + '（' + c.trim().slice(0, 30) + '）'));
    }
    return { ok: [...hit].filter(([, v]) => v.size === 1).map(([name, v]) => ({ name, company: [...v][0] })), two: [...hit].filter(([, v]) => v.size > 1).map(([n, v]) => n + '（' + [...v].join('、') + '）'), odd: [...odd], none: names.filter((n) => !hit.has(n) && ![...odd].some((o) => o.startsWith(n + '（'))) };
  };
  let coKey = '', coShow = null;
  const coPanel = () => {
    const names = get(K) ? unknownCo() : [], k = names.join('|'), host = document.querySelector('.nv');
    if (!host || (k === coKey && (!k || document.getElementById('nv-cofill')))) return;
    coKey = k;
    const old = document.getElementById('nv-cofill'); if (old) old.remove();
    coShow = null;
    if (!names.length) return;
    const sec = mk('section', null, 'nv-panel nv-cofill'); sec.id = 'nv-cofill';
    sec.append(mk('h3', names.length + ' 人的派遣会社还没填', 'nv-h'), mk('p', names.join('、'), 'nv-sub'), mk('p', '打开登记表，点任意一格，按 Ctrl+A、Ctrl+C；回到这里按 Ctrl+V，再按回车保存。', 'nv-sub'));
    const box = mk('textarea', null, 'nv-paste'); box.rows = 1; box.placeholder = '在这里按 Ctrl+V 粘贴'; box.setAttribute('aria-label', '粘贴登记表内容');
    const out = mk('div', null, 'nv-coout'); out.setAttribute('aria-live', 'polite');
    const show = (text) => {
      const m = matchCo(text, names); out.replaceChildren();
      m.ok.forEach((x) => { const d = mk('div', null, 'nv-coline'); d.append(mk('b', x.name), document.createTextNode(' → ' + x.company)); out.append(d); });
      if (m.two.length) out.append(mk('div', '登记了两家，请在卡片上手动选：' + m.two.join('、'), 'c-bad'));
      if (m.odd.length) out.append(mk('div', '看板里没有这家会社：' + m.odd.join('、'), 'c-bad'));
      if (m.none.length) out.append(mk('div', (m.ok.length || m.two.length || m.odd.length ? '还没找到：' + m.none.join('、') + '。' : '没有找到这些人。') + '可能还没登记，或名字写法不同，可以在卡片上手动选', 'nv-sub'));
      // 登记表里有别人的个人信息，认出来以后就把剪贴板清空
      if ((m.ok.length || m.two.length || m.odd.length) && navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText('').catch(() => {});
      if (!m.ok.length) return;
      const acts = mk('div', null, 'nv-acts'); acts.style.justifyContent = 'flex-start';
      const save = btn('保存这 ' + m.ok.length + ' 人', async () => {
        save.disabled = true; save.textContent = '保存中…';
        try { await sendCo(m.ok); run(); } catch (e) { save.disabled = false; save.textContent = '保存这 ' + m.ok.length + ' 人'; acts.append(mk('span', e.message, 'c-bad')); }
      }, true);
      acts.append(save); out.append(acts); save.focus();
    };
    coShow = show;
    box.addEventListener('input', () => { box.value = ''; });
    const line = mk('div', null, 'nv-coin'); line.append(box);
    const link = get('nv-co-link');
    if (link && /^https:\/\/[a-z0-9]+\.feishu\.cn\//.test(link)) { const a = mk('a', '打开登记表', 'nv-act'); a.href = link; a.target = '_blank'; a.rel = 'noopener noreferrer'; line.append(a); }
    sec.append(line, out);
    host.insertBefore(sec, document.querySelector('.nv-layout') || host.children[1] || null);
  };
  // 不用先点输入框，在页面任何地方粘贴都行（正在填别的输入框时除外）
  document.addEventListener('paste', (e) => {
    const t = e.target;
    if (!coShow || (t && t.closest && t.closest('input,select,textarea:not(.nv-paste)'))) return;
    e.preventDefault(); coShow(e.clipboardData.getData('text/plain'));
  });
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
  after = () => { coPanel(); banner(); };
  document.addEventListener('visibilitychange', () => { if (!document.hidden) look(); });
  window.addEventListener('online', () => { lastTry = 0; look(); });
  window.addEventListener('hashchange', adminPanel);
  document.addEventListener('DOMContentLoaded', () => { adminPanel(); restore(); look(); setInterval(look, 6e4); });
  window.__runDraws = run;
  let t; window.addEventListener('resize', () => { clearTimeout(t); t = setTimeout(run, 150); });
})();

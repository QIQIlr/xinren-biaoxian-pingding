#!/usr/bin/env python3
"""看板数据更新程序（由 run.py 调用）。
  update.py event   读取 GitHub 收到的事件（飞书推送的评定、网页上点的建议优化/已留用/已优化），写进 data/
  update.py sync    飞书每天送来的全量核对：漏收的补上，对不上的提醒
  update.py wms     从 WMS 看板读取名单里每个人的作业量，写进 data/wms.csv（网页上点「同步WMS作业数据」时，当天的数也取）
  update.py build   合并 data/ 里的数据，重新生成 index.html
原则：先全部检查完再写文件。有一处不对就整个停下（退出码 1），原来的数据一个字都不动。
只用标准库。事件内容一律当作数据处理，不会拼进命令里执行。
"""
import csv, datetime, hashlib, http.client, io, json, os, re, ssl, subprocess, sys, time, unicodedata, urllib.error, urllib.parse, urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, 'data')
FEISHU = os.path.join(DATA, 'feishu')
JST = datetime.timezone(datetime.timedelta(hours=9))
EVAL_F = ['评定日期', '姓名', '仓库', '组别', '综合评定', '组长评语', '效率指标', '班次', '工作时间段', '来源', '提交时间']
DAILY_F = ['姓名', '日期', '星期', '主要作业', '拣货包裹', '拣货任务', '增值包裹', '增值任务', '上架件数', '在岗时长', '区域']
PEOPLE_F = ['姓名', '所在组', '排班星期', '上班', '下班', '排班时长', '工作时长', '说明', '派遣会社', '状态', '状态日期', '建议', '建议理由', '建议日期']
DONE = ('已留用', '已优化')
ADVICE = '建议优化'
REASON_MAX = 200                     # 建议理由最多几个字，和网页上的输入框一致
VERDICT = ('', '不达标', '继续观察', '表现良好')
WAREHOUSE = ('瑞江仓库', '松户仓库')     # 评定里没有写仓库的，都是瑞江仓库（2026-12-28 以前只有瑞江）
STATUS = os.path.join(ROOT, 'status.json')
ORDER = os.path.join(DATA, 'order.json')
KEY_EXPIRES = '2027-12-24'          # 飞书和看板用的 GitHub 密钥到期日，提前 30 天提醒
COMPANY = ('バリューアップ', '株式会社ムーセン', '金谷国际商事株式会社', 'Neware', '长城株式会社', '宏達株式会社', '众腾', 'ARVAS', '神田通商', 'キャリアサービスさくらんぼ', 'SL株式会社', '株式会社楽一番')


def read_csv(name):
    p = os.path.join(DATA, name)
    if not os.path.exists(p):
        return []
    with open(p, encoding='utf-8-sig', newline='') as f:
        return list(csv.DictReader(f))


def dump_csv(rows, fields):
    b = io.StringIO()
    w = csv.DictWriter(b, fieldnames=fields, lineterminator='\n', extrasaction='ignore')
    w.writeheader()
    w.writerows(rows)
    return b.getvalue()


def write(path, text):
    """先写临时文件再替换，不会留下写了一半的文件。"""
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path + '.tmp', 'w', encoding='utf-8', newline='') as f:
        f.write(text)
    os.replace(path + '.tmp', path)


def read_json(path, default):
    if not os.path.exists(path):
        return default
    with open(path, encoding='utf-8') as f:
        return json.load(f)


def dump(obj):
    return json.dumps(obj, ensure_ascii=False, indent=1) + '\n'


def now():
    return datetime.datetime.now(JST)


# ---------------------------------------------------------------- 运行状态与问题记录（status.json，网页和飞书都读它）
def status():
    return read_json(STATUS, {})


def stamp(**kv):
    s = status()
    s.update(kv)
    write(STATUS, dump(s))


def problem(key, text=None):
    """记下一个问题；text 为空表示这个问题已经好了。"""
    s = status()
    ps = [x for x in s.get('问题', []) if x['k'] != key]
    if text:
        since = next((x['since'] for x in s.get('问题', []) if x['k'] == key), now().isoformat(timespec='seconds'))
        ps.append({'k': key, 't': re.sub(r'\s+', ' ', text)[:400], 'since': since, 'last': now().isoformat(timespec='seconds')})
    s['问题'] = sorted(ps, key=lambda x: x['since'])
    write(STATUS, dump(s))


# ---------------------------------------------------------------- 先后顺序：同一条记录，后发的不会被先发的盖掉
def run_no():
    return int(os.environ.get('GITHUB_RUN_ID') or 0)


def newer(key, order):
    """这次运行比上次改这条的那次更晚（或就是同一次）才算数。"""
    return run_no() >= order.get(key, 0) or not run_no()


def save_order(order, keys):
    n = run_no()
    if n:
        for k in keys:
            order[k] = n
        keep = sorted(order.items(), key=lambda x: (-x[1], x[0]))[:1500]
        write(ORDER, dump(dict(sorted(keep))))


def flat(v):
    """飞书可能把一个字段发成文字、数字、列表或 {text:..} 对象，统一变成文字。"""
    if v is None:
        return ''
    if isinstance(v, bool):
        return '是' if v else ''
    if isinstance(v, float) and v.is_integer():
        return str(int(v))
    if isinstance(v, (list, tuple)):
        return '、'.join(x for x in (flat(i) for i in v) if x)
    if isinstance(v, dict):
        for k in ('text', 'name', 'value'):
            if k in v:
                return flat(v[k])
        return ''
    return str(v).strip()


def to_date(v):
    """2026/12/23、2026-12-23 10:00、2026年12月23日、毫秒或秒时间戳 → 2026-12-23（日本时间）"""
    t = flat(v)
    if re.fullmatch(r'\d{13}|\d{10}', t):
        s = int(t) / (1000 if len(t) == 13 else 1)
        return datetime.datetime.fromtimestamp(s, JST).strftime('%Y-%m-%d')
    m = re.search(r'(\d{4})\s*[-/年.]\s*(\d{1,2})\s*[-/月.]\s*(\d{1,2})', t)
    if not m:
        return ''
    try:
        return datetime.date(*map(int, m.groups())).isoformat()
    except ValueError:
        return ''


def clean_days(v):
    return '、'.join(x.strip() for x in re.split(r'[,，、\s]+', flat(v)) if x.strip())


# ---------------------------------------------------------------- 事件
def payload():
    with open(os.environ['GITHUB_EVENT_PATH'], encoding='utf-8') as f:
        ev = json.load(f)
    p = ev.get('client_payload') or {}
    if not isinstance(p, dict):
        sys.exit('收到的内容格式不对')
    return ev.get('action') or '', p


class Odd(Exception):
    """这一条评定的内容有问题（和传送过程无关），需要人看一下。"""


def decode(q):
    """飞书公式把整条记录编码成一段文字，避免引号、换行弄坏格式；这里还原成一条评定。"""
    p = {k: v[0] for k, v in urllib.parse.parse_qs(q, keep_blank_values=True, errors='strict').items()}
    rid = flat(p.get('rid'))
    if not re.fullmatch(r'[A-Za-z0-9_-]{3,64}', rid):
        sys.exit('这条推送没有正确的记录编号')
    rec = {
        '评定日期': to_date(p.get('date')),
        '姓名': re.sub(r'\s+', '', flat(p.get('name'))),
        '组别': flat(p.get('group')),
        '综合评定': flat(p.get('verdict')),
        '组长评语': re.sub(r'\s*\n\s*', ' ', flat(p.get('comment')).replace('\r', '\n')).strip(),
        '效率指标': flat(p.get('metric')),
        '班次': clean_days(p.get('days')),
        '工作时间段': flat(p.get('hours')),
        '来源': '问卷',
        '提交时间': flat(p.get('at')),
        '长度': len(q),
    }
    wh = flat(p.get('wh'))
    if wh and wh != WAREHOUSE[0]:                        # 飞书只在不是瑞江仓库时才送这一项，以前的记录不受影响
        rec['仓库'] = wh
    if not rec['姓名'] or not flat(p.get('date')):
        return rid, None
    who = rec['姓名'][:20] + ' ' + (rec['评定日期'][5:] or '')
    if not rec['评定日期']:
        raise Odd(who + '的日期认不出来：' + flat(p.get('date'))[:30])
    if rec['综合评定'] not in VERDICT:
        raise Odd(who + ' 的「综合评定」认不出来：' + rec['综合评定'][:20] + '（只认不达标、继续观察、表现良好）')
    if wh and wh not in WAREHOUSE:
        raise Odd(who + ' 的「仓库」认不出来：' + wh[:20] + '（只认瑞江仓库、松户仓库）')
    if any(len(str(v)) > 3000 for v in rec.values()) or len(rec['姓名']) > 40:
        raise Odd(who + ' 的内容过长')
    return rid, rec


def rec_path(rid):
    return os.path.join(FEISHU, rid + '.json')


def on_event():
    kind, p = payload()
    if kind == 'set-status':
        return set_status(flat(p.get('name')), flat(p.get('status')), to_date(p.get('date')))
    if kind == 'set-advice':
        return set_advice(flat(p.get('name')), flat(p.get('advice')), flat(p.get('reason')), to_date(p.get('date')))
    if kind == 'set-company':
        items = p.get('list') if isinstance(p.get('list'), list) else [p]
        return set_companies([(flat(x.get('name')), flat(x.get('company')), x.get('new') is True) for x in items[:200] if isinstance(x, dict)])
    if kind not in ('eval-upsert', 'eval-delete'):
        sys.exit('不认识的事件')
    q = p.get('q')
    if isinstance(q, str) and not q.strip():             # 姓名或日期还没填时，飞书公式是空的
        return print('姓名或日期还没填，先不收')
    if not isinstance(q, str):
        q = urllib.parse.urlencode({k: flat(v) for k, v in p.items()})
    order = read_json(ORDER, {})
    if kind == 'eval-delete':
        rid = flat((urllib.parse.parse_qs(q).get('rid') or [''])[0])
        if not re.fullmatch(r'[A-Za-z0-9_-]{3,64}', rid):
            sys.exit('这条推送没有正确的记录编号')
        rec = None
    else:
        try:
            rid, rec = decode(q)
        except Odd as e:
            sys.exit(str(e))
    if not newer('eval:' + rid, order):
        return print('这条已经有更新的版本，跳过')
    if rec is None:                                      # 删掉了，或者姓名、日期被清空
        if os.path.exists(rec_path(rid)):
            os.remove(rec_path(rid))
    else:
        write(rec_path(rid), dump(rec))
    save_order(order, ['eval:' + rid])
    left = [x for x in status().get('出错记录', []) if x != rid]      # 出过错的那条改好了，提醒就撤掉
    if not left:
        problem('event')
        problem('sync-odd')
    stamp(最近推送=now().isoformat(timespec='seconds'), 出错记录=left)
    print('已删除一条评定' if rec is None else '已更新一条评定')


def on_event_failed(text):
    try:
        rid = flat((urllib.parse.parse_qs(payload()[1].get('q') or '').get('rid') or [''])[0])[:64]
    except (Exception, SystemExit):
        rid = ''
    ids = sorted(set(status().get('出错记录', [])) | {rid or '?'})
    problem('event', text if len(ids) == 1 else text + '（一共有 %d 条没写进去，这是最近的一条）' % len(ids))
    stamp(出错记录=ids)


# ---------------------------------------------------------------- 每天核对：飞书把最近的记录全部再送一遍
def parse_index(text):
    """「记录编号~长度~效率指标~综合评定~月日~姓名」一条接一条。"""
    out = {}
    for part in re.split(r'(?=rec[0-9A-Za-z]{6,}~\d+~)', text):
        part = part.strip(' ,，、;；\r\n\t')
        if not part:
            continue
        x = part.split('~')
        if len(x) < 4 or not re.fullmatch(r'rec[0-9A-Za-z]{6,}', x[0]) or not x[1].isdigit():
            sys.exit('飞书送来的核对数据格式不对')
        if x[0] in out:
            sys.exit('飞书送来的核对数据里有重复的编号')
        out[x[0]] = {'长度': int(x[1]), '效率指标': x[2].strip(), '综合评定': x[3].strip(), '谁': (urllib.parse.unquote(x[5]) + ' ' + x[4][:2].lstrip('0') + '/' + x[4][2:].lstrip('0')) if len(x) > 5 and len(x[4]) == 4 else '有一条'}
    return out


def same_num(a, b):
    try:
        return float(a or 0) == float(b or 0) and bool(a) == bool(b)
    except ValueError:
        return a == b


def on_sync():
    kind, p = payload()
    if kind != 'feishu-sync':
        sys.exit('不认识的事件')
    count = lambda k: int(float(flat(p.get(k)))) if re.fullmatch(r'\d+(\.0+)?', flat(p.get(k))) else -1
    m = count('m')
    full = [x.strip(' ,，、;；\r\n\t') for x in re.split(r'(?=rid=)', flat(p.get('full')))]
    full = [x for x in full if x]
    index, mark = parse_index(flat(p.get('index'))), parse_index(flat(p.get('mark')))
    # 条数对不上，说明飞书这次没有送完整，整个不用。
    # full、mark：最近两天的全文和核对码，必须一一对应；index：最近 7 天的核对码，条数必须等于飞书报的 m
    if len(full) != len(mark) or len(index) != m:
        sys.exit('飞书这次送来的核对数据不完整（应有 %d、%d 条，收到 %d、%d 条）' % (len(mark), m, len(full), len(index)))
    got, odd = {}, {}
    for q in full:
        rid = flat((urllib.parse.parse_qs(q).get('rid') or [''])[0])
        if rid not in mark or mark[rid]['长度'] != len(q):
            sys.exit('飞书送来的核对数据被截断了')
        if rid in got or rid in odd:
            sys.exit('飞书送来的核对数据里有重复的记录')
        try:
            rec = decode(q)[1]
        except Odd as e:                                 # 只有这一条不收，其他的照常
            odd[rid] = str(e)
            continue
        if rec is None:
            sys.exit('飞书送来的核对数据里有空白的记录')
        got[rid] = rec
    index.update(mark)
    order = read_json(ORDER, {})
    old = {fn[:-5]: read_json(os.path.join(FEISHU, fn), {}) for fn in (os.listdir(FEISHU) if os.path.isdir(FEISHU) else []) if fn.endswith('.json')}
    bare = lambda r: {k: v for k, v in r.items() if k != '长度'}
    save, added, fixed = {}, [], []
    for rid, rec in got.items():
        if old.get(rid) == rec or not newer('eval:' + rid, order):
            continue
        save[rid] = rec
        if rid not in old:
            added.append(rec)
        elif bare(old[rid]) != bare(rec):
            fixed.append(rec)
    # 更早几天的只核对，不带全文：缺的、改过却没推过来的，要提醒
    lost = []
    for rid, x in index.items():
        if rid in got or rid in odd or not newer('eval:' + rid, order):
            continue
        r = old.get(rid)
        if r is None or ('长度' in r and r['长度'] != x['长度']) or not same_num(r['效率指标'], x['效率指标']) or r['综合评定'] != x['综合评定']:
            lost.append(x['谁'])
    # 飞书里已经没有、看板还留着的：连续两次核对都没有才删；一次超过 3 条不自动删
    t = now()
    lo, hi = (t - datetime.timedelta(days=6)).strftime('%Y%m%d%H%M%S'), (t - datetime.timedelta(hours=2)).strftime('%Y%m%d%H%M%S')
    gone = [rid for rid, r in old.items() if rid not in index and rid not in got and lo < r.get('提交时间', '') < hi and newer('eval:' + rid, order)]
    before = set(status().get('待删', []))
    drop = [r for r in gone if r in before] if len(gone) <= 3 else []
    # ---- 到这里全部检查完，开始写 ----
    for rid, rec in save.items():
        write(rec_path(rid), dump(rec))
    for rid in drop:
        os.remove(rec_path(rid))
    save_order(order, ['eval:' + r for r in list(save) + drop])
    stamp(最近核对=t.isoformat(timespec='seconds'), 待删=sorted(set(gone) - set(drop)), 出错记录=sorted(odd))
    who = lambda xs: '、'.join(sorted(xs)[:10]) + (' 等 %d 条' % len(xs) if len(xs) > 10 else '')
    size = len(json.dumps(p).encode())
    problem('sync-size', '飞书每次核对送来的内容已经有 %d KB，快到 GitHub 的上限 64 KB，人再多就要改成分批送' % (size // 1024) if size > 48 * 1024 else None)
    problem('sync')
    problem('sync-late')
    problem('event')
    problem('sync-odd', '有 %d 条评定的内容认不出来，没有写进看板：%s。请在「② 评定结果」里改好，看板会自动重新收' % (len(odd), who(odd.values())) if odd else None)
    problem('sync-lost', '飞书里有 %d 条旧评定和看板对不上：%s。请在「② 评定结果」里找到它，随便改一个字再改回来，看板就会重新收到' % (len(lost), who(lost)) if lost else None)
    problem('sync-gone', '看板里有 %d 条评定，飞书里已经找不到，数量太多没有自动删：%s' % (len(gone), who([old[r]['姓名'] + ' ' + old[r]['评定日期'][5:] for r in gone])) if len(gone) > 3 else None)
    print('核对完成：飞书 %d 条，补收 %d 条，更正 %d 条，删除 %d 条，对不上 %d 条' % (len(index), len(added), len(fixed), len(drop), len(lost)))


def person(name):
    """取名单里这个人的一行；只在评定里出现过、名单里还没有的，补一行空的。"""
    name = re.sub(r'\s+', '', name)
    rows = read_csv('people.csv')
    if not name or len(name) > 40 or name not in {r['姓名'] for r in rows} | {e['姓名'] for e in merged_evals()}:
        sys.exit('名单里没有这个人，已忽略')
    row = next((r for r in rows if r['姓名'] == name), None)
    if row is None:
        row = {k: '' for k in PEOPLE_F}
        row['姓名'] = name
        rows.append(row)
    return rows, row


def set_status(name, status, date):
    if status not in DONE + ('',):
        sys.exit('状态不正确，已忽略')
    rows, row = person(name)
    order = read_json(ORDER, {})
    if not newer('status:' + row['姓名'], order):
        return print('这个人已经有更新的状态，跳过')
    row['状态'] = status
    row['状态日期'] = (date or now().strftime('%Y-%m-%d')) if status else ''
    keys = ['status:' + row['姓名']]
    if status == '已留用':                                 # 决定留下了，原来「建议优化」的建议就撤掉；比这更早点的建议后到了也不算
        row.update(建议='', 建议理由='', 建议日期='')
        keys.append('advice:' + row['姓名'])
    write(os.path.join(DATA, 'people.csv'), dump_csv(rows, PEOPLE_F))
    save_order(order, keys)
    problem('click')
    print('已更新状态')


def set_advice(name, advice, reason, date):
    """给领导的建议：人还在名单里，评定和数据照常更新；advice 为空表示撤回。"""
    if advice not in (ADVICE, ''):
        sys.exit('建议的内容不正确，已忽略')
    reason = re.sub(r'[\x00-\x1f\x7f-\x9f\ufeff\s]+', ' ', reason).strip()
    if len(reason) > REASON_MAX:
        sys.exit('建议的理由太长，最多 %d 个字' % REASON_MAX)
    rows, row = person(name)
    order = read_json(ORDER, {})
    if not newer('advice:' + row['姓名'], order):
        return print('这个人已经有更新的建议，跳过')
    row.update(建议=advice, 建议理由=reason if advice else '', 建议日期=(date or now().strftime('%Y-%m-%d')) if advice else '')
    write(os.path.join(DATA, 'people.csv'), dump_csv(rows, PEOPLE_F))
    save_order(order, ['advice:' + row['姓名']])
    problem('click')
    print('已更新建议' if advice else '已撤回建议')


def set_companies(items):
    order, done = read_json(ORDER, {}), []
    known = set(COMPANY) | {r['派遣会社'] for r in read_csv('people.csv')}
    # new：小助手从登记表里原样读出来的、看板还没有的会社。只收像会社名的内容
    if not items or any(c not in known and not (new and re.fullmatch(r'[\w（）()・&＆ .\-]{2,30}', c)) or not c for _, c, new in items):
        sys.exit('派遣会社不在列表里')
    for name, _, _ in items:
        person(name)                                     # 先确认每个人都在名单里，再开始写
    for name, company, _ in items:
        rows, row = person(name)
        if not newer('company:' + row['姓名'], order):
            continue
        row['派遣会社'] = company
        write(os.path.join(DATA, 'people.csv'), dump_csv(rows, PEOPLE_F))
        done.append('company:' + row['姓名'])
    save_order(order, done)
    problem('click')
    print('已更新派遣会社', len(done), '人')


# ---------------------------------------------------------------- 合并
def merged_evals():
    fei = []
    if os.path.isdir(FEISHU):
        for fn in sorted(os.listdir(FEISHU)):
            if fn.endswith('.json'):
                fei.append(read_json(os.path.join(FEISHU, fn), {}))
    have = {(r['姓名'], r['评定日期']) for r in fei}
    # 同一个人同一天，飞书推送过来的替换以前手动导入的
    base = [r for r in read_csv('evals.csv') if r['来源'] != '问卷' or (r['姓名'], r['评定日期']) not in have]
    fei.sort(key=lambda r: (r['评定日期'], r.get('提交时间', '')))
    return base + fei


def merged_daily():
    m = {}
    for r in read_csv('daily.csv') + read_csv('wms.csv'):
        m[(r['姓名'], r['日期'])] = r
    # 白天手动同步过、当天还没结束：组长在那之后又交了当天的评定，就先用组长填的，等下一次同步再以 WMS 为准
    cut = status().get('WMS截至', '')
    for e in merged_evals() if cut else []:
        n = re.search(r'\d+(\.\d+)?', unicodedata.normalize('NFKC', str(e['效率指标'] or '')))
        if e['评定日期'] == cut[:10] and str(e.get('提交时间') or '')[:12] > re.sub(r'\D', '', cut) and e['来源'] != '补录' and re.search('增值|拣货|上架', e['组别']) and n and float(n[0]) >= 5:
            m.pop((e['姓名'], e['评定日期']), None)
    return sorted(m.values(), key=lambda r: (r['姓名'], r['日期']))


# ---------------------------------------------------------------- WMS
CERT = {}


def wms_opener(cert):
    """看板用的是自签名证书时，只认 WMS_CERT 里登记的那一张；对不上就不发请求。没填则按正常规则检查。"""
    pin = re.sub(r'[^0-9a-f]', '', re.sub(r'(?i)sha-?256', '', cert).lower())
    if not pin:
        return urllib.request.build_opener()
    if len(pin) != 64:
        sys.exit('WMS_CERT 不完整：SHA-256 指纹应该是 64 位')

    class Pinned(http.client.HTTPSConnection):
        def connect(self):
            super().connect()
            CERT['der'] = self.sock.getpeercert(True)
            if hashlib.sha256(CERT['der']).hexdigest() != pin:
                self.close()
                sys.exit('WMS 看板的证书和登记的不一样，已停止读取。可能是看板换了证书，也可能填成了「公钥」那一行')

    ctx = ssl.create_default_context()
    ctx.check_hostname = False
    ctx.verify_mode = ssl.CERT_NONE             # 改由上面的指纹核对，比对不上不会发送任何内容

    class Handler(urllib.request.HTTPSHandler):
        def https_open(self, req):
            return self.do_open(Pinned, req, context=ctx)
    return urllib.request.build_opener(Handler())


def cert_days(der):
    """证书还有几天到期；读不出来返回 None。"""
    try:
        t = subprocess.run(['openssl', 'x509', '-inform', 'DER', '-noout', '-enddate'], input=der, capture_output=True, timeout=10).stdout.decode()
        return (datetime.datetime.strptime(t.split('=')[1].strip(), '%b %d %H:%M:%S %Y %Z') - datetime.datetime.utcnow()).days
    except Exception:
        return None


def wms():
    url = os.environ.get('WMS_URL', '').strip()
    if not url:
        sys.exit('没有设置 WMS 地址')
    if 'api.php' not in url:                    # 直接粘贴看板网址也可以，自动换成取数地址
        url = urllib.parse.urljoin(url if '://' in url else 'http://' + url, '/api.php?action=data')
    quick = os.environ.get('WMS_NOW') == 'true'      # 网页上点的「同步WMS作业数据」：马上去取，当天的数也要
    opener = wms_opener(os.environ.get('WMS_CERT', ''))
    j = wms_get(opener, url)
    # 看板只有在有人打开「绩效」页时才会去 WMS 取新数据。这里和打开页面一样，过期了就请它更新一次，再等它更新完
    sec = lambda: (j.get('sections') or {}).get('perf') or {} if isinstance(j, dict) else {}
    if quick or sec().get('stale'):
        try:
            opener.open(urllib.request.Request(url.replace('action=data', 'action=run&section=perf'), data=b'', headers={'User-Agent': 'xinren-dashboard'}), timeout=60).close()
        except Exception as e:
            print('请看板更新时没有回应：' + type(e).__name__)
        fast = bool(os.environ.get('FAST'))
        for i in range(3 if fast else 48):      # 最多等 8 分钟
            time.sleep(0 if fast else 10)
            j = wms_get(opener, url)
            if not sec().get('refreshing') and (not sec().get('stale') or sec().get('error')):
                break
    apply_wms(j, now(), quick)
    if quick:
        stamp(手动对账=now().isoformat(timespec='seconds'))
    left = cert_days(CERT.get('der', b''))
    problem('cert-soon', 'WMS 看板的证书还有 %d 天到期。到期换新证书后，看板会先停止对账，需要重新登记一次证书' % left if left is not None and left <= 30 else None)


def wms_get(opener, url):
    waits = [5, 15, 30, 60, 90] if not os.environ.get('FAST') else [0]      # FAST 只在演练时用
    for i in range(len(waits) + 1):
        try:
            with opener.open(urllib.request.Request(url, headers={'User-Agent': 'xinren-dashboard'}), timeout=40) as r:
                body = r.read()
            return json.loads(body)
        except Exception as e:                  # 不打印地址
            why = getattr(e, 'reason', e)
            if isinstance(why, ssl.SSLCertVerificationError):
                sys.exit('WMS 看板的证书不受信任')
            if isinstance(e, ValueError):
                err = 'WMS 看板返回的不是数据，可能改版了，或者加了登录'
            else:
                err = 'WMS 看板连不上（%s）' % ('HTTP %d' % e.code if isinstance(e, urllib.error.HTTPError) else type(why).__name__)
            if i < len(waits):
                time.sleep(waits[i])
    sys.exit(err + '，试了 %d 次' % (len(waits) + 1))


KINDS = {'20': '合箱拣货', '39': '单箱拣货', '32': '合箱增值', '33': '单箱增值'}      # 算进作业量的四种


def tidy_wms(j):
    """把 WMS 返回的内容逐项检查一遍；格式有任何一处和平时不同，就停下。"""
    try:
        sec = j['sections']['perf']
        if sec.get('error') and not sec.get('data'):
            sys.exit('WMS 看板自己报错了，没有给出数据')
        d = sec['data']
        types = d['perf'].get('types')
        if types is not None and any(types.get(k) != v for k, v in KINDS.items()):
            sys.exit('WMS 的作业类型和以前不一样了，不能确定哪些算拣货、哪些算增值')
        tasks, shelves = d['perf']['tasks'] or {}, d['perf'].get('shelves') or {}
        made = str(d.get('generatedAt') or '')
        isn = lambda v: isinstance(v, (int, float)) and not isinstance(v, bool) and v >= 0
        for day, kinds in tasks.items():
            datetime.date.fromisoformat(day)
            for areas in kinds.values():
                for ps in areas.values():
                    for x in ps.values():
                        assert len(x) >= 4 and all(isn(v) for v in x[:4]) and x[0] <= 5000 and x[1] <= 50000
        for day, areas in shelves.items():
            datetime.date.fromisoformat(day)
            for ps in areas.values():
                assert all(isn(x) and x <= 100000 for x in ps.values())
    except (KeyError, TypeError, ValueError, AttributeError, AssertionError):
        sys.exit('WMS 看板的数据格式和平时不一样，可能改版了')
    sick = 'WMS 看板最近一次更新失败，作业量停在 ' + made if sec.get('error') else 'WMS 看板提示部分数据没有读到' if d['perf'].get('warnings') or d['perf'].get('excludedError') else None
    return tasks, shelves, made, types or {}, sick


def apply_wms(j, t, quick=False):
    tasks, shelves, made, types, sick = tidy_wms(j)
    # 看板自己多久没更新了
    m = re.match(r'(\d{4}-\d\d-\d\d)[ T](\d\d):(\d\d)', made)
    age = (t.replace(tzinfo=None) - datetime.datetime.strptime(' '.join([m[1], m[2] + ':' + m[3]]), '%Y-%m-%d %H:%M')).total_seconds() / 3600 if m else None
    # 某一天的数据，要等看板在当天晚上 9 点以后更新过才收，免得半天的件数算进完成率。以看板自己的更新时间为准，不是读取的时间
    seen_at = t.replace(tzinfo=None) - datetime.timedelta(hours=age) if age is not None and age >= 0 else t.replace(tzinfo=None)
    full = (seen_at - datetime.timedelta(hours=21)).strftime('%Y-%m-%d')      # 已经结束的最后一天
    # 网页上点的同步，当天的数也收，同时记下截至几点；没下班的人网页上会写明，晚上再用最终的数替换
    limit = seen_at.strftime('%Y-%m-%d') if quick else full
    cut = status().get('WMS截至', '')
    cut = seen_at.strftime('%Y-%m-%d %H:%M') if limit > full else cut if cut[:10] > limit else ''
    names = {r['姓名'] for r in read_csv('people.csv')} | {r['姓名'] for r in merged_evals()}
    old = {(r['姓名'], r['日期']): r for r in read_csv('wms.csv')}
    if not tasks and t.day > 5:                 # 月初放假时可能确实还没有作业
        sys.exit('WMS 看板没有返回任何作业数据')
    lo = min(tasks) if tasks else '9999'
    got, odd = {}, set()
    blank = lambda: dict(pp=0, pt=0, vp=0, vt=0, s=0, a=None, b=None)
    for d in sorted(set(tasks) | set(shelves)):
        if d > limit or d < lo:
            continue
        for k, areas in (tasks.get(d) or {}).items():
            for ps in areas.values():
                for n, x in ps.items():
                    n = re.sub(r'\s+', '', n)
                    if n not in names:
                        continue
                    if k not in KINDS:
                        if not types or k not in types or re.search('拣货|增值', types[k]):
                            odd.add(types.get(k, k))
                        continue
                    g = got.setdefault((n, d), blank())
                    if k in ('20', '39'):
                        g['pt'] += x[0]; g['pp'] += x[1]
                    else:
                        g['vt'] += x[0]; g['vp'] += x[1]
                    if x[2] > 0 and 0 <= x[3] - x[2] <= 16 * 3600e3:      # WMS 偶尔没记下开始时间；件数照算，时间不用
                        g['a'] = x[2] if g['a'] is None else min(g['a'], x[2])
                        g['b'] = x[3] if g['b'] is None else max(g['b'], x[3])
        for ps in (shelves.get(d) or {}).values():
            for n, x in ps.items():
                n = re.sub(r'\s+', '', n)
                if n in names:
                    got.setdefault((n, d), blank())['s'] += x
    new = {}
    for (n, d), g in got.items():
        kind = '拣货' if g['pp'] and g['pp'] >= g['vp'] else '增值' if g['vt'] else '上架'
        new[(n, d)] = {
            '姓名': n, '日期': d, '星期': '周' + '一二三四五六日'[datetime.date.fromisoformat(d).weekday()], '主要作业': kind,
            '拣货包裹': g['pp'], '拣货任务': g['pt'], '增值包裹': g['vp'], '增值任务': g['vt'], '上架件数': g['s'],
            '在岗时长': '' if g['a'] is None else round((g['b'] - g['a']) / 3600000, 2), '区域': '',
        }
    # ---- 和上次收到的比：过去的日子不应该变少。少了很多，说明这次没有返回完整，整次不用 ----
    size = lambda r: int(r['拣货包裹'] or 0) + int(r['增值任务'] or 0) + int(r['上架件数'] or 0)
    seen = {k: r for k, r in old.items() if lo <= k[1] <= limit and k[0] in names}
    lack = sorted(k for k in seen if k not in new)
    less = sorted(k for k in seen if k in new and size(new[k]) < size(seen[k]))
    force = os.environ.get('ACCEPT') == 'true'
    if len(lack) + len(less) > 3 and not force:
        sys.exit('WMS 返回的数据比上次少了：%d 条不见了，%d 条数字变小（共 %d 条）。先不用这次的数据' % (len(lack), len(less), len(seen)))
    # 只有一两条不见了：先保留原来的，连续两天都没有，才以 WMS 为准删掉
    wait0, wait = status().get('WMS缺', {}), {}
    for n, d in lack:
        k = n + '|' + d
        first = wait0.get(k) or t.isoformat(timespec='seconds')
        if not force and (t - datetime.datetime.fromisoformat(first)).total_seconds() < 44 * 3600:
            wait[k] = first
    keep = {k: r for k, r in old.items() if k[1] < lo or (k[1] > limit and k[0] in names) or (k[0] + '|' + k[1]) in wait}
    keep.update(new)
    # ---- 到这里全部检查完，开始写 ----
    rows = [keep[k] for k in sorted(keep)]
    write(os.path.join(DATA, 'wms.csv'), dump_csv(rows, DAILY_F))
    last = max([d for d in tasks if d <= limit and tasks[d]], default=status().get('WMS数据到', ''))
    stamp(最近对账=t.isoformat(timespec='seconds'), WMS数据到=last, WMS截至=cut, WMS缺=wait)
    problem('wms')
    problem('wms-old', sick or 'WMS 看板自己已经 %d 小时没有更新了（最后更新 %s），作业量可能不是最新' % (age, made) if sick or (age is not None and age > 26) else '读不到 WMS 看板的更新时间，看板可能改版了' if age is None else None)
    problem('wms-kind', 'WMS 出现了新的作业类型 %s，还没有算进作业量' % '、'.join(sorted(odd)) if odd else None)
    problem('wms-lack', 'WMS 里有 %d 条以前有的记录不见了：%s。看板先保留原来的数字，明天还没有就以 WMS 为准' % (len(wait), '、'.join(k.replace('|', ' ') for k in sorted(wait))) if wait else None)
    print('WMS 已更新到', limit, '共', len(rows), '条，数字变小', len(less), '条，不见了', len(lack), '条')


# ---------------------------------------------------------------- 定时自检：别的环节有没有按时工作
def watch():
    s, t = status(), now()
    hours = lambda k: (t - datetime.datetime.fromisoformat(s[k])).total_seconds() / 3600 if s.get(k) else None
    h = hours('最近核对')
    problem('sync-late', '飞书已经 %d 小时没有送来核对数据。请打开表格右上角「自动化」，看「看板同步-晚上核对」「看板同步-早上核对」是不是被关掉或运行失败' % h if h is not None and h > 26 else None)
    left = (datetime.date.fromisoformat(KEY_EXPIRES) - t.date()).days
    problem('key-soon', 'GitHub 密钥还有 %d 天到期（%s），到期后飞书就推不过来了，请提前换一个新的' % (left, KEY_EXPIRES) if 0 <= left <= 30 else None)
    if h is not None and h < 26 and left < 0:
        problem('key-soon')


# ---------------------------------------------------------------- 生成网页
def build(out=None):
    src = os.path.join(ROOT, 'src')
    rd = lambda n: open(os.path.join(src, n), encoding='utf-8').read()
    people = read_csv('people.csv')
    raw = {
        'daily': dump_csv(merged_daily(), DAILY_F),
        'people': dump_csv(people, PEOPLE_F),
        'evals': dump_csv(merged_evals(), EVAL_F),
        'companies': dump_csv([{'名称': c} for c in dict.fromkeys(COMPANY + tuple(sorted(r['派遣会社'] for r in people if r['派遣会社'])))], ['名称']),
        'att': open(os.path.join(DATA, 'att.csv'), encoding='utf-8-sig').read(),
        'checked': dump_csv(read_csv('checked.csv'), ['姓名', '日期', '说明']),   # 已经人工核实、不用再提醒的
    }
    s = rd('index.html').replace('<meta name="dash-one-writer">\n', '').replace('<meta name="dash-form" content="dashboard">\n', '')
    # 评语里就算写了 </script> 也不会弄坏网页
    js = json.dumps(raw, ensure_ascii=False).replace('<', '\\u003c').replace('\u2028', '\\u2028').replace('\u2029', '\\u2029')
    ver = hashlib.sha256((js + status().get('WMS截至', '') + rd('index.html') + rd('shim.js') + rd('tokens.css') + rd('d3.js')).encode()).hexdigest()[:16]
    stamp(更新=now().isoformat(timespec='seconds'), 日期=now().strftime('%Y-%m-%d'), 版本=ver)
    pub = {k: v for k, v in status().items() if k in ('更新', '版本', '最近核对', '最近对账', '手动对账', 'WMS数据到', 'WMS截至', '问题')}
    shim = rd('shim.js').replace('__STATUS__', json.dumps(pub, ensure_ascii=False).replace('<', '\\u003c')).replace('__RAW__', js)
    i = s.index('<style>') + len('<style>')
    s = s[:i] + '\n' + rd('tokens.css') + s[i:]
    html = ('<!DOCTYPE html>\n<html lang="zh-CN">\n<head>\n<meta charset="utf-8">\n'
            '<meta name="viewport" content="width=device-width, initial-scale=1">\n'
            '<meta name="robots" content="noindex, nofollow">\n<meta name="referrer" content="no-referrer">\n'
            '<title>现场新人表现评定</title>\n'
            '<link rel="icon" href="data:,">\n'
            '<script id="d3">' + rd('d3.js') + '</script>\n'
            '</head>\n<body>\n<div id="dash-root">\n<script>\n' + shim + '\n</script>\n' + s +
            '\n<script>window.__runDraws();</script>\n</div>\n'
            # 万一浏览器没能把内容画出来，至少说清楚，不留一张空白页
            '<script id="guard">addEventListener("load",function(){var n=document.querySelector(\'[data-draw="nav"]\');if(!n||!n.children.length){var p=document.createElement("p");p.textContent="页面没有正常显示，请刷新一次；还是不行，请换用 Chrome 打开。";p.style.cssText="padding:24px;font-size:16px";document.body.prepend(p)}});</script>\n'
            '</body>\n</html>\n')
    write(out or os.path.join(ROOT, 'index.html'), html)
    print('网页已生成')


def finish():
    """把检查结果写成一句话，飞书每天来读这个文件。"""
    qa = read_json(os.environ['QA_OUT'], None) if os.environ.get('QA_OUT') else None
    s = status()
    if qa is not None:
        s.update({k: qa[k] for k in ('需要核对', '缺会社')})
    ps = [x['t'] for x in s.get('问题', [])]
    qa = s.get('需要核对', [])
    s['状态'] = '有问题' if ps else '需要核对' if qa else '正常'
    # 飞书提醒里顺便写上怎么做；网页上领导也看得到，只写事实
    todo = lambda x: x + '（打开看板，点右上角的「同步派遣会社」）' if x.startswith('没有派遣会社：') else x
    s['内容'] = '；'.join(['【程序】' + x for x in ps] + ['【数据】' + todo(x) for x in qa]) or '没有发现问题'
    # date：飞书核对和 WMS 对账都完成的那一天；飞书早晚各看一次，不是今天就说明有环节停了
    s.update(date=min(s.get('最近核对', ''), s.get('最近对账', ''))[:10], state='bad' if ps else 'check' if qa else 'ok', text=s['内容'].replace('"', '”'))      # 飞书工作流读这三项
    write(STATUS, dump(s))


if __name__ == '__main__':
    cmd = sys.argv[1]
    {'event': on_event, 'sync': on_sync, 'wms': wms, 'watch': watch, 'finish': finish,
     'event-failed': lambda: on_event_failed(sys.argv[2]),
     'problem': lambda: problem(sys.argv[2], sys.argv[3] if len(sys.argv) > 3 else None),
     'build': lambda: build(sys.argv[2] if len(sys.argv) > 2 else None)}[cmd]()

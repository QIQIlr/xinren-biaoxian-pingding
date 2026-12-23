#!/usr/bin/env python3
"""看板数据更新程序。
  update.py event   读取 GitHub 收到的事件（飞书推送的评定、网页上点的已留用/已优化），写进 data/
  update.py wms     从 WMS 看板读取名单里每个人的作业量，写进 data/wms.csv
  update.py build   合并 data/ 里的数据，重新生成 index.html
只用标准库。事件内容一律当作数据处理，不会拼进命令里执行。
"""
import csv, datetime, hashlib, http.client, io, json, os, re, ssl, sys, time, urllib.error, urllib.parse, urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, 'data')
FEISHU = os.path.join(DATA, 'feishu')
JST = datetime.timezone(datetime.timedelta(hours=9))
EVAL_F = ['评定日期', '姓名', '组别', '综合评定', '组长评语', '效率指标', '班次', '工作时间段', '来源']
DAILY_F = ['姓名', '日期', '星期', '主要作业', '拣货包裹', '拣货任务', '增值包裹', '增值任务', '上架件数', '在岗时长', '区域']
DONE = ('已留用', '已优化')
COMPANY = ('バリューアップ', '株式会社ムーセン', '金谷国际商事株式会社', 'Neware', '长城株式会社', '宏達株式会社', '众腾', 'ARVAS', '神田通商', 'さくらんぼ', '株式会社楽一番')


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
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, 'w', encoding='utf-8', newline='') as f:
        f.write(text)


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
def on_event():
    with open(os.environ['GITHUB_EVENT_PATH'], encoding='utf-8') as f:
        ev = json.load(f)
    kind, p = ev.get('action') or '', ev.get('client_payload') or {}
    if isinstance(p.get('q'), str) and not p['q'].strip():   # 姓名或日期还没填时，飞书公式是空的
        return print('姓名或日期还没填，先不收')
    if isinstance(p.get('q'), str):            # 飞书公式把整条记录编码成一段文字，避免引号、换行弄坏格式
        q = p['q']
        p = {k: v[0] for k, v in urllib.parse.parse_qs(q, keep_blank_values=True).items()}
    if kind == 'set-status':
        return set_status(flat(p.get('name')), flat(p.get('status')), to_date(p.get('date')))
    if kind == 'set-company':
        items = p.get('list') if isinstance(p.get('list'), list) else [p]
        return set_companies([(flat(x.get('name')), flat(x.get('company'))) for x in items[:200] if isinstance(x, dict)])
    rid = flat(p.get('rid'))
    if not re.fullmatch(r'[A-Za-z0-9_-]{3,64}', rid):
        sys.exit('这条推送没有正确的记录编号，已忽略')
    path = os.path.join(FEISHU, rid + '.json')
    if kind == 'eval-delete':
        if os.path.exists(path):
            os.remove(path)
        return print('已删除一条评定')
    if kind != 'eval-upsert':
        sys.exit('不认识的事件')
    rec = {
        '评定日期': to_date(p.get('date')) or flat(p.get('date')),
        '姓名': re.sub(r'\s+', '', flat(p.get('name'))),
        '组别': flat(p.get('group')),
        '综合评定': flat(p.get('verdict')),
        '组长评语': re.sub(r'\s*\n\s*', ' ', flat(p.get('comment')).replace('\r', '\n')).strip(),
        '效率指标': flat(p.get('metric')),
        '班次': clean_days(p.get('days')),
        '工作时间段': flat(p.get('hours')),
        '来源': '问卷',
    }
    if not rec['姓名'] or not rec['评定日期']:
        # 新建记录时可能先建空行再填内容：没填完的先不收；以前收过的，说明被清空了，删掉
        if os.path.exists(path):
            os.remove(path)
        return print('姓名或日期还没填，先不收')
    if any(len(v) > 3000 for v in rec.values()) or len(rec['姓名']) > 40:
        sys.exit('内容过长，已忽略')
    rec['提交时间'] = flat(p.get('at'))
    write(path, json.dumps(rec, ensure_ascii=False, indent=1) + '\n')
    print('已更新一条评定')


def person(name):
    """取名单里这个人的一行；只在评定里出现过、名单里还没有的，补一行空的。"""
    name = re.sub(r'\s+', '', name)
    rows = read_csv('people.csv')
    if not name or len(name) > 40 or name not in {r['姓名'] for r in rows} | {e['姓名'] for e in merged_evals()}:
        sys.exit('名单里没有这个人，已忽略')
    row = next((r for r in rows if r['姓名'] == name), None)
    if row is None:
        row = {k: '' for k in rows[0]}
        row['姓名'] = name
        rows.append(row)
    return rows, row


def set_status(name, status, date):
    if status not in DONE + ('',):
        sys.exit('状态不正确，已忽略')
    rows, row = person(name)
    row['状态'] = status
    row['状态日期'] = (date or datetime.datetime.now(JST).strftime('%Y-%m-%d')) if status else ''
    write(os.path.join(DATA, 'people.csv'), dump_csv(rows, list(rows[0])))
    print('已更新状态')


def set_companies(items):
    good = 0
    for name, company in items:
        if company not in COMPANY:
            print('有一条的派遣会社不在列表里，已跳过')
            continue
        rows, row = person(name)
        row['派遣会社'] = company
        write(os.path.join(DATA, 'people.csv'), dump_csv(rows, list(rows[0])))
        good += 1
    if not good:
        sys.exit('没有可以更新的派遣会社')
    print('已更新派遣会社', good, '人')


# ---------------------------------------------------------------- 合并
def merged_evals():
    fei = []
    if os.path.isdir(FEISHU):
        for fn in sorted(os.listdir(FEISHU)):
            if fn.endswith('.json'):
                with open(os.path.join(FEISHU, fn), encoding='utf-8') as f:
                    fei.append(json.load(f))
    have = {(r['姓名'], r['评定日期']) for r in fei}
    # 同一个人同一天，飞书推送过来的替换以前手动导入的
    base = [r for r in read_csv('evals.csv') if r['来源'] != '问卷' or (r['姓名'], r['评定日期']) not in have]
    fei.sort(key=lambda r: (r['评定日期'], r.get('提交时间', '')))
    return base + fei


def merged_daily():
    m = {}
    for r in read_csv('daily.csv') + read_csv('wms.csv'):
        m[(r['姓名'], r['日期'])] = r
    return sorted(m.values(), key=lambda r: (r['姓名'], r['日期']))


# ---------------------------------------------------------------- WMS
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
            if hashlib.sha256(self.sock.getpeercert(True)).hexdigest() != pin:
                self.close()
                sys.exit('WMS 看板的证书和登记的不一样，已停止读取。可能是看板换了证书，也可能填成了「公钥」那一行')

    ctx = ssl.create_default_context()
    ctx.check_hostname = False
    ctx.verify_mode = ssl.CERT_NONE             # 改由上面的指纹核对，比对不上不会发送任何内容

    class Handler(urllib.request.HTTPSHandler):
        def https_open(self, req):
            return self.do_open(Pinned, req, context=ctx)
    return urllib.request.build_opener(Handler())


def wms():
    url = os.environ.get('WMS_URL', '').strip()
    if not url:
        return print('还没有设置 WMS 地址，跳过对账')
    if 'api.php' not in url:                    # 直接粘贴看板网址也可以，自动换成取数地址
        url = urllib.parse.urljoin(url if '://' in url else 'http://' + url, '/api.php?action=data')
    opener = wms_opener(os.environ.get('WMS_CERT', ''))
    err = None
    for i in range(3):
        try:
            with opener.open(urllib.request.Request(url, headers={'User-Agent': 'xinren-dashboard'}), timeout=40) as r:
                j = json.loads(r.read())
            break
        except Exception as e:                  # 不打印地址
            why = getattr(e, 'reason', e)
            if isinstance(why, ssl.SSLCertVerificationError):
                sys.exit('WMS 看板的证书不受信任：请在 GitHub Secrets 里添加 WMS_CERT（证书的 SHA-256 指纹）')
            err = type(why).__name__ if not isinstance(e, urllib.error.HTTPError) else 'HTTP %d' % e.code
            if i < 2:
                time.sleep(5 * (i + 1))
    else:
        sys.exit('WMS 看板连不上：' + str(err) + '（如果只能在公司网络打开，GitHub 就访问不到）')
    apply_wms(j, datetime.datetime.now(JST))


def apply_wms(j, now):
    perf = j['sections']['perf']['data']['perf']
    tasks, shelves = perf['tasks'], perf.get('shelves') or {}
    if not tasks:
        sys.exit('WMS 看板没有返回数据')
    # 当天的数据要到晚上 9 点以后才收，免得半天的件数算进完成率
    limit = now.strftime('%Y-%m-%d') if now.hour >= 21 else (now - datetime.timedelta(days=1)).strftime('%Y-%m-%d')
    names = {r['姓名'] for r in read_csv('people.csv')} | {r['姓名'] for r in merged_evals()}
    got = {}
    for d in sorted(set(tasks) | set(shelves)):
        if d > limit:
            continue
        for t, areas in (tasks.get(d) or {}).items():
            if t not in ('20', '39', '32', '33'):
                continue
            for area, ps in areas.items():
                for n, x in ps.items():
                    if n not in names:
                        continue
                    g = got.setdefault((n, d), dict(pp=0, pt=0, vp=0, vt=0, s=0, a=None, b=None))
                    if t in ('20', '39'):
                        g['pt'] += x[0]; g['pp'] += x[1]
                    else:
                        g['vt'] += x[0]; g['vp'] += x[1]
                    g['a'] = x[2] if g['a'] is None else min(g['a'], x[2])
                    g['b'] = x[3] if g['b'] is None else max(g['b'], x[3])
        for area, ps in (shelves.get(d) or {}).items():
            for n, x in ps.items():
                if n in names:
                    got.setdefault((n, d), dict(pp=0, pt=0, vp=0, vt=0, s=0, a=None, b=None))['s'] += x
    old = {(r['姓名'], r['日期']): r for r in read_csv('wms.csv')}
    lo = min(tasks)
    keep = {k: r for k, r in old.items() if k[1] < lo or k[1] > limit}
    for (n, d), g in got.items():
        kind = '拣货' if g['pp'] and g['pp'] >= g['vp'] else '增值' if g['vt'] else '上架'
        keep[(n, d)] = {
            '姓名': n, '日期': d, '星期': '周' + '一二三四五六日'[datetime.date.fromisoformat(d).weekday()], '主要作业': kind,
            '拣货包裹': g['pp'], '拣货任务': g['pt'], '增值包裹': g['vp'], '增值任务': g['vt'], '上架件数': g['s'],
            '在岗时长': '' if g['a'] is None else round((g['b'] - g['a']) / 3600000, 2), '区域': '',
        }
    rows = [keep[k] for k in sorted(keep)]
    write(os.path.join(DATA, 'wms.csv'), dump_csv(rows, DAILY_F))
    print('WMS 已更新到', limit, '共', len(rows), '条')


# ---------------------------------------------------------------- 生成网页
def build(out=None):
    src = os.path.join(ROOT, 'src')
    rd = lambda n: open(os.path.join(src, n), encoding='utf-8').read()
    people = read_csv('people.csv')
    raw = {
        'daily': dump_csv(merged_daily(), DAILY_F),
        'people': dump_csv(people, list(people[0])),
        'evals': dump_csv(merged_evals(), EVAL_F),
        'companies': '名称\n' + '\n'.join(COMPANY) + '\n',
        'att': open(os.path.join(DATA, 'att.csv'), encoding='utf-8-sig').read(),
        'checked': dump_csv(read_csv('checked.csv'), ['姓名', '日期', '说明']),   # 已经人工核实、不用再提醒的
    }
    s = rd('index.html').replace('<meta name="dash-one-writer">\n', '').replace('<meta name="dash-form" content="dashboard">\n', '')
    # 评语里就算写了 </script> 也不会弄坏网页
    js = json.dumps(raw, ensure_ascii=False).replace('<', '\\u003c').replace('\u2028', '\\u2028').replace('\u2029', '\\u2029')
    shim = rd('shim.js').replace('__RAW__', js)
    i = s.index('<style>') + len('<style>')
    s = s[:i] + '\n' + rd('tokens.css') + s[i:]
    html = ('<!DOCTYPE html>\n<html lang="zh-CN">\n<head>\n<meta charset="utf-8">\n'
            '<meta name="viewport" content="width=device-width, initial-scale=1">\n'
            '<meta name="robots" content="noindex, nofollow">\n<meta name="referrer" content="no-referrer">\n'
            '<title>瑞江仓 新人表现评定</title>\n'
            '<script src="https://cdnjs.cloudflare.com/ajax/libs/d3/7.9.0/d3.min.js"></script>\n'
            '</head>\n<body>\n<div id="dash-root">\n<script>\n' + shim + '\n</script>\n' + s +
            '\n<script>window.__runDraws();</script>\n</div>\n</body>\n</html>\n')
    write(out or os.path.join(ROOT, 'index.html'), html)
    print('网页已生成')


if __name__ == '__main__':
    cmd = sys.argv[1]
    {'event': on_event, 'wms': wms, 'build': lambda: build(sys.argv[2] if len(sys.argv) > 2 else None)}[cmd]()

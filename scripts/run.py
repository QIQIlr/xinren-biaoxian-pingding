#!/usr/bin/env python3
"""一次更新的全过程：取最新数据 → 写入这次的改动 → 重新生成网页 → 检查 → 保存 → 确认网页真的更新了。
任何一步出错：这次的改动整个不用，保留上一次正确的数据，把原因写进 status.json（网页顶部和飞书都会提示），
同时开一条 GitHub Issue（会发邮件），并以失败结束。
好几条同时到的时候，后到的会在最新数据上重新做一遍，谁都不会被覆盖。
"""
import json, os, random, re, subprocess, sys, time, urllib.error, urllib.parse, urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
os.chdir(ROOT)
REPO = os.environ.get('GITHUB_REPOSITORY', '')
API = os.environ.get('GITHUB_API_URL', 'https://api.github.com')
TOKEN = os.environ.get('GH_TOKEN', '')
TRIES = 60
TITLE = {
    'event': '有一条评定没有写进看板', 'click': '看板上点的「建议优化 / 已留用 / 已优化 / 派遣会社」没有保存成功', 'sync': '飞书每天的核对没有通过',
    'sync-late': '飞书没有按时送来核对数据', 'sync-lost': '有旧评定和飞书对不上', 'sync-odd': '有评定的内容认不出来', 'sync-gone': '有评定在飞书里找不到了', 'sync-size': '飞书核对的内容快到上限',
    'wms': 'WMS 对账没有成功', 'wms-old': 'WMS 看板自己没有更新', 'wms-kind': 'WMS 出现新的作业类型', 'wms-lack': 'WMS 有记录不见了',
    'cert-soon': 'WMS 证书快到期', 'key-soon': 'GitHub 密钥快到期', 'build': '网页生成或检查没有通过', 'pages': '网页没有发布成功',
}


def sh(*a, **k):
    return subprocess.run(a, text=True, capture_output=True, **k)


def git(*a):
    return sh('git', *a)


def step(*a, **env):
    """跑一步；返回出错原因，正常返回空。"""
    try:
        r = sh(*a, env={**os.environ, **env}, timeout=600)
    except subprocess.TimeoutExpired:
        return '超过 10 分钟没有完成'
    if r.stdout.strip():
        print(r.stdout.strip(), flush=True)
    if r.returncode == 0:
        return ''
    print(r.stderr.strip(), flush=True)
    lines = [x.strip() for x in r.stderr.strip().split('\n') if x.strip()]
    why = next((x for x in lines if re.match(r'\w*Error: ', x)), lines[-1] if lines else '程序中断')
    return re.sub(r'^Error: ', '', why)[:300]


def up(*a, **env):
    return step(sys.executable, 'scripts/update.py', *a, **env)


def rollback():
    git('checkout', '-q', '--', '.')
    git('clean', '-fdq', 'data', 'status.json')


def checkpoint():
    git('add', '-A', 'data', 'status.json', 'index.html')


def make(qa='/tmp/qa.json'):
    """生成网页并检查；返回出错原因。"""
    if os.path.exists(qa):
        os.remove(qa)
    return up('build') or step('node', 'scripts/check.mjs', QA=qa, NO_COMPARE='1' if os.environ.get('ACCEPT') == 'true' else '') or up('finish', QA_OUT=qa)


def once(mode, extra):
    """在最新数据上做一遍，返回这次遇到的错误。"""
    bad = []
    kind = os.environ.get('EVENT_ACTION', '')
    for name, key, why in {
        'event': [('event', 'click' if kind.startswith('set-') else 'event', '')],
        'sync': [('sync', 'sync', ''), ('wms', 'wms', ''), ('watch', 'build', '')],
        'wms': [('wms', 'wms', ''), ('watch', 'build', '')],
        'note': [],
    }[mode]:
        checkpoint()
        err = up(name)
        if err:
            rollback()
            bad.append((key, err))
    tell = {'event': '。其他评定不受影响；改好以后会自动重新收，漏掉的每天早晚核对时也会补上', 'click': '。请回到看板再点一次', 'sync': '。看板先保留原来的数据，下次核对会再试', 'wms': '。看板先保留原来的数据，' + ('可以过一会儿再点一次' if kind == 'wms-sync' else '下次会再试'), 'build': ''}
    for key, err in bad:
        up(*(['event-failed'] if key == 'event' else ['problem', key]), TITLE[key] + '：' + err + tell[key])
    for key, text in extra.items():
        up('problem', key, text)
    if mode in ('sync', 'wms') and not extra:
        up('problem', 'pages')
    if not any(k == 'build' for k, _ in bad):
        up('problem', 'build')
    checkpoint()
    err = make()
    if err:                                     # 新数据做出来的网页有问题：整个退回，只登记问题
        git('reset', '-q', '--hard', 'HEAD')
        bad.append(('build', err))
        up('problem', 'build', TITLE['build'] + '：' + err + '。看板先保留上一次正确的内容')
        checkpoint()
        if make():                              # 连旧数据也生成不了：网页文件不动，只更新状态
            git('checkout', '-q', 'HEAD', '--', 'index.html')
            up('finish')
    return bad


def save(mode, extra=None):
    names = {'event': '评定或状态', 'sync': '飞书每天核对', 'wms': 'WMS 对账', 'note': '登记问题'}
    for i in range(TRIES):
        if git('fetch', '-q', 'origin', 'main').returncode or git('reset', '-q', '--hard', 'FETCH_HEAD').returncode:
            time.sleep(5)
            continue
        git('clean', '-fdq', 'data')
        bad = once(mode, extra or {})
        checkpoint()
        if git('diff', '--cached', '--quiet').returncode == 0:
            print('没有变化')
            return bad, True
        git('commit', '-q', '-m', '自动更新：' + names[mode])
        if git('push', '-q', 'origin', 'HEAD:main').returncode == 0:
            print('已保存' + ('（第 %d 次）' % (i + 1) if i else ''))
            return bad, True
        time.sleep(random.uniform(0.5, 4) + min(i, 20) * 0.3)
    return [], False


def live():
    """等网页发布好：线上 status.json 的时间不早于刚保存的这一份。"""
    if not REPO or os.environ.get('SKIP_LIVE'):
        return True
    mine = json.load(open('status.json', encoding='utf-8'))['更新']
    owner, name = REPO.split('/')
    url = 'https://%s.github.io/%s/status.json?t=' % (owner.lower(), name)
    for i in range(40):
        time.sleep(15)
        try:
            with urllib.request.urlopen(url + str(time.time()), timeout=20) as r:
                if json.loads(r.read())['更新'] >= mine:
                    print('网页已经发布，等了约 %d 秒' % ((i + 1) * 15))
                    return True
        except Exception:
            pass
    return False


def api(method, path, body=None):
    q = urllib.request.Request(API + path, method=method, data=json.dumps(body).encode() if body is not None else None,
                               headers={'Authorization': 'Bearer ' + TOKEN, 'Accept': 'application/vnd.github+json', 'User-Agent': 'xinren-dashboard'})
    with urllib.request.urlopen(q, timeout=30) as r:
        return json.loads(r.read() or b'null')


def lark(text):
    hook = os.environ.get('FEISHU_WEBHOOK', '').strip()
    if not hook:
        return
    q = urllib.request.Request(hook, data=json.dumps({'msg_type': 'text', 'content': {'text': text}}).encode(), headers={'Content-Type': 'application/json'})
    with urllib.request.urlopen(q, timeout=30) as r:
        b = json.loads(r.read() or b'{}')
    if b.get('code'):
        raise RuntimeError('飞书没有收下提醒')


def alarm(extra=None):
    """每个问题开一条 Issue，好了自动关掉。已经开着的不会重复开。Issue 是公开的，不写人名。"""
    if not TOKEN or not REPO:
        return
    want = {x['k']: x['since'] for x in json.load(open('status.json', encoding='utf-8')).get('问题', [])}
    want.update(extra or {})
    have = {}
    for x in api('GET', '/repos/%s/issues?state=open&per_page=100&creator=%s' % (REPO, urllib.parse.quote('github-actions[bot]'))):
        for k, t in TITLE.items():
            if x['title'] == '【看板提醒】' + t:
                have[k] = x['number']
    owner, name = REPO.split('/')
    page = 'https://%s.github.io/%s/' % (owner.lower(), name)
    for k in want:
        if k not in have:
            t = TITLE.get(k, k)
            api('POST', '/repos/%s/issues' % REPO, {'title': '【看板提醒】' + t, 'assignees': [owner], 'body': t + '。\n\n看板已经停在上一次正确的数据上，没有写入有问题的内容。\n具体原因见看板顶部的红色提示：' + page + '\n\n问题解决后，这条会自动关闭。'})
            lark('【现场新人表现评定】' + t + '\n看板已停在上一次正确的数据上。详情看网页顶部的红色提示：' + page)
            print('已发出提醒：' + t)
    for k, n in have.items():
        if k not in want:
            api('POST', '/repos/%s/issues/%d/comments' % (REPO, n), {'body': '已经恢复正常。'})
            api('PATCH', '/repos/%s/issues/%d' % (REPO, n), {'state': 'closed'})
            lark('【现场新人表现评定】已恢复：' + TITLE[k])
            print('已关闭提醒：' + TITLE[k])


def main():
    mode = sys.argv[1]
    git('config', 'user.name', '看板自动更新')
    git('config', 'user.email', 'github-actions[bot]@users.noreply.github.com')
    bad, saved = save(mode)
    extra = {}
    if not saved:
        extra['build'] = ''
        print('试了 %d 次都没有保存成功' % TRIES)
    elif mode != 'event' and not live():
        text = TITLE['pages'] + '：数据已经更新，但 10 分钟后网页还是旧的'
        save('note', {'pages': text})
        bad.append(('pages', text))
        extra['pages'] = ''
    try:
        alarm(extra)
    except Exception as e:
        print('提醒没有发出去：' + type(e).__name__ + ' ' + str(getattr(e, 'code', '')))
        bad.append(('alarm', ''))
    if bad or not saved:
        print('这次有问题：' + '、'.join(TITLE.get(k, k) for k, _ in bad))
        sys.exit(1)


if __name__ == '__main__':
    main()

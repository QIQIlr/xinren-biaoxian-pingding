#!/usr/bin/env python3
"""把 helper/ 打包成 helper.zip（网页上「下载小助手」用）。改了 helper/ 里的文件以后运行一次。"""
import os, zipfile
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
src = os.path.join(ROOT, 'helper')
with zipfile.ZipFile(os.path.join(ROOT, 'helper.zip'), 'w', zipfile.ZIP_DEFLATED) as z:
    for n in sorted(os.listdir(src)):
        i = zipfile.ZipInfo(n, (2026, 1, 1, 0, 0, 0))      # 时间固定，内容没变时压缩包也不变
        i.compress_type, i.external_attr = zipfile.ZIP_DEFLATED, 0o644 << 16
        z.writestr(i, open(os.path.join(src, n), 'rb').read())
print('已打包')

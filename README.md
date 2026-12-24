# 瑞江仓 新人表现评定

网页：https://qiqilr.github.io/xinren-biaoxian-pingding/

- `index.html`、`status.json` 由程序自动生成，不要手动改。
- `src/` 网页源码；`data/` 数据；`scripts/` 更新程序。

## 怎么更新
1. 飞书「② 评定结果」新增、修改、删除记录 → 马上推送过来（`eval-upsert`、`eval-delete`）。
2. 飞书每天 08:20、23:20 各送一次最近的记录来核对（`feishu-sync`，自动化「看板同步-早上核对」「看板同步-晚上核对」）：漏掉的补上，对不上的提醒。
3. 每次核对之后和 WMS 自动对账；GitHub 自己的定时（22:23、09:37、13:10，日本时间）是备用。
4. 管理模式里点「建议优化」「已留用」「已优化」、选派遣会社 → 写进 `data/people.csv`（`set-advice`、`set-status`、`set-company`）。
   「建议优化」只是给领导的建议，人还在名单里，数据照常更新；点「已留用」时建议会自动撤掉。

## 出错时
`scripts/run.py` 每一步都先检查完再写。有任何一处不对：这次的内容整个不用，保留上一次正确的数据，然后
- 把原因写进 `status.json`，网页顶部显示提示；
- 开一条标题以「【看板提醒】」开头的 Issue（会发邮件），好了自动关闭；
- 飞书每天 08:50、23:50 读 `status.json`（工作流「看板出错提醒-早」「看板出错提醒-晚」）。有问题、日期不是今天、或者网页打不开，都会发消息。

网页自己也会看时间：超过 26 小时没有更新，就算其他环节全都停了，也会在顶部写出来。

WMS 数据突然变少时会被拦下。确认 WMS 没错的话：Actions → 看板自动更新 → Run workflow → 勾选确认 → 运行。

## 本地检查
`python3 scripts/update.py build && node scripts/check.mjs`

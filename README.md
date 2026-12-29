# 信息工作台 · 作品集合

零维护的 GitHub 原生信息平台：Issues 是唯一数据源，Projects 可作看板视图，GitHub Actions 自动升级优先级、同步状态、生成作品集合页面。无需自建服务器、数据库或后台。

## 怎么用

1. **新增条目**：[新建 Issue](../../issues/new/choose)，选「任务 / 待办」「作品 / 项目」或「信息条目」。模板自动带好 `type:*`、`status:*`、`P2` 标签；在正文填 `YYYY-MM-DD` 截止日期。
2. **改状态**：只改 `status:*` 标签。打上 `status:done` 会自动关闭 Issue；重开 Issue 会自动回到 `status:todo`。
3. **改优先级**：默认 `P2`，可手动标 `P0`–`P3`；系统只会**向上升级**，不会自动降级。
4. **看板视图**：在仓库 Projects 标签页把本仓库 Issue 加入看板，按 `status:*` 分列即可。
5. **作品页**：[https://SZMOFEI.github.io/info-workbench/](https://SZMOFEI.github.io/info-workbench/) 随 Issue 变更自动重新生成；不想公开的条目加 `hide-from-portfolio` 标签。

## 自动升级规则

| 触发条件 | 动作 |
|---|---|
| 已过截止日期 | 升到 `P0`，加 `overdue`，留评论并推送通知 |
| 距截止日期 ≤ 3 天 | 至少升到 `P1` |
| 超过 14 天无更新 | 至少升到 `P1`，加 `needs-attention` |
| 带 `blocked` 标签 | 至少升到 `P1` |
| 打上 `status:done` | 自动关闭 Issue，状态与标签保持一致 |

同一天的同一升级只留一条评论，避免刷屏。截止日期写在正文任意位置的 `Due: YYYY-MM-DD` 或表单生成的「截止日期 / 目标日期 / 复核日期」字段中。

## 通知（可选）

在仓库 Settings → Secrets and variables → Actions 新建 `FEISHU_WEBHOOK`，填入飞书自定义机器人地址，升级时会推送消息；不配置则只留 GitHub 评论与通知。若机器人开了关键词校验，建议在消息模板中加入对应关键词。

## 维护清单

几乎为零：标签由 `labels.json` 定义，两个 workflow 分别负责升级与建站，全部使用 Node 内置模块，无依赖安装。首次在空仓库初始化标签可运行 `GITHUB_TOKEN=... node scripts/setup-labels.mjs`。

# Issue tracker：GitHub

本仓库的 issue 与 spec 都记录为 GitHub issue。所有操作使用 `gh` CLI。

## 约定

- **创建 issue**：`gh issue create --title "..." --body "..."`。多行正文用 heredoc。
- **读取 issue**：`gh issue view <number> --comments`，用 `jq` 过滤评论并同时取标签。
- **列出 issue**：`gh issue list --state open --json number,title,body,labels,comments --jq '[.[] | {number, title, body, labels: [.labels[].name], comments: [.comments[].body]}]'`，按需加 `--label` 与 `--state` 过滤。
- **评论**：`gh issue comment <number> --body "..."`
- **加 / 去标签**：`gh issue edit <number> --add-label "..."` / `--remove-label "..."`
- **关闭**：`gh issue close <number> --comment "..."`

仓库从 `git remote -v` 推断；在 clone 里运行时 `gh` 会自动识别。

## Pull request 作为 triage 面

**PRs as a request surface：no。**（若本仓库把外部 PR 当功能请求处理，改为 `yes`；`/triage` 会读这个开关。）

设为 `yes` 时，PR 走与 issue 相同的标签和状态，用 `gh pr` 系列等价命令：

- **读 PR**：`gh pr view <number> --comments` 与 `gh pr diff <number>`。
- **列出待 triage 的外部 PR**：`gh pr list --state open --json number,title,body,labels,author,authorAssociation,comments`，只保留 `authorAssociation` 为 `CONTRIBUTOR`、`FIRST_TIME_CONTRIBUTOR` 或 `NONE` 的（丢掉 `OWNER`/`MEMBER`/`COLLABORATOR`）。
- **评论 / 打标 / 关闭**：`gh pr comment`、`gh pr edit --add-label`/`--remove-label`、`gh pr close`。

GitHub 的 issue 与 PR 共用一个编号空间，裸的 `#42` 可能是两者之一：先用 `gh pr view 42` 解析，失败再 `gh issue view 42`。

## 当技能说「发布到 issue tracker」

创建一个 GitHub issue。

## 当技能说「取相关工单」

运行 `gh issue view <number> --comments`。

## Wayfinding 操作

供 `/wayfinder` 使用。**地图（map）**是单独一张 issue，**子票（child）**是普通 issue。

- **地图**：单独一张带 `wayfinder:map` 标签的 issue，正文放 Notes / Decisions-so-far / Fog。`gh issue create --label wayfinder:map`。
- **子票**：作为 GitHub sub-issue 挂到地图上（对 sub-issues 端点调 `gh api`）。若 sub-issues 未启用，把子票加进地图正文的任务列表，并在子票正文顶部写 `Part of #<map>`。标签：`wayfinder:<type>`（`research`/`prototype`/`grilling`/`task`）。认领后把票 assign 给驱动的开发者。
- **阻塞关系**：GitHub **原生 issue dependencies**，是规范且 UI 可见的表示。加边：`gh api --method POST repos/<owner>/<repo>/issues/<child>/dependencies/blocked_by -F issue_id=<blocker-db-id>`，其中 `<blocker-db-id>` 是阻塞方的数字 **database id**（`gh api repos/<owner>/<repo>/issues/<n> --jq .id`），不是 `#number` 也不是 `node_id`。GitHub 报告 `issue_dependencies_summary.blocked_by`（只算未关闭的阻塞方，是实时门槛）。若 dependencies 不可用，回退为子票正文顶部的 `Blocked by: #<n>, #<n>` 一行。所有阻塞方都关闭后，子票才算解除阻塞。
- **Frontier 查询**：列出地图的未关闭子票（`gh issue list --state open`，限定到地图的 sub-issues / 任务列表），丢掉有未关闭阻塞方（`issue_dependencies_summary.blocked_by > 0`，或 `Blocked by` 行里有未关闭 issue）或已有 assignee 的；按地图顺序取第一个。
- **认领**：`gh issue edit <n> --add-assignee @me`，这是会话的第一个写操作。
- **解决**：`gh issue comment <n> --body "<answer>"`，然后 `gh issue close <n>`，再把上下文指针（gist + 链接）追加到地图的 Decisions-so-far。

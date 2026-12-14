# AGENTS.md

本仓库给 agent 的入口说明。技能相关的配置见下面 `## Agent skills` 一节；各配置的完整规则在 `docs/agents/` 下对应文件里。

## Agent skills

### Issue tracker

本仓库的 issue 记录在 GitHub Issues，通过 `gh` CLI 操作。See `docs/agents/issue-tracker.md`。

### Triage labels

triage 五个规范角色保留默认标签字符串：`needs-triage`、`needs-info`、`ready-for-agent`、`ready-for-human`、`wontfix`。See `docs/agents/triage-labels.md`。

### Domain docs

single-context —— 仓库根目录一份共用的 GLOSSARY.md，架构决策放 `docs/adr/`。See `docs/agents/domain.md`。

# parser2plugin

把 toolswithagent v2 工作台的**业务交互面**（标准字段映射表、事件标注确认表、草稿与应用）搬进 DSH 会话的插件，判定与写回仍由 `parser-skills` 的 Python 脚本承担。

## 技能的唯一源

**本仓 `skills/parser-skills/` 是 `parser-skills` 技能的唯一权威来源。**

`D:\Agent\agent2skill` 已**冻结只读**：它的 `skills/`、`tests/`、`testdata/`、`docs/research/` 已整体迁入本仓（见 [ADR-0003](docs/adr/0003-skills-source-of-truth.md)），此后技能的任何改动只在本仓发生。`agent2skill` 保留为历史快照，不再接受改动；仍在使用它的地方会拿到旧版本，这是自觉接受的代价。

别处要用这个技能，直接从本仓 `skills/parser-skills/` 目录拷走——它是自包含目录，不依赖本仓其它部分。

## 目录

```
skills/parser-skills/     技能正文与脚本（自包含）
  SKILL.md                路由与消歧表
  _shared/                共用脚本：标准目录、配置读写、事件绑定、候选检索……
  assets/                 标准字段表、同义词、标签规则
  log-classification/     日志类型分类
  field-mapping/          标准字段映射（候选、收口、手动调整、应用）
  field-adjust/           字段增删改（改事件名称/级别的唯一通道）
  enum-mapping/           枚举提取、填充与取消映射
  threat-type/            威胁类型映射
tests/                    技能回归测试（pytest）
testdata/                 测试用样例配置
docs/adr/                 架构决策
docs/agents/              仓库 agent 约定（tracker、标签、文档布局）
docs/research/            研究记录
GLOSSARY.md               术语表——写代码与文档一律用这套词
AGENTS.md                 agent 入口说明
```

## 跑测试

```
python -m pytest tests -q
```

当前基线：Python 3.11，pytest 8.3.5，**640 passed**。

技能的脚本与测试按相对路径定位仓库根（`tests/` 与 `skills/` 必须同级），所以直接在本仓根执行即可，无需安装或设置 `PYTHONPATH`。

技能唯一的第三方依赖是 `openpyxl`（4 处延迟导入），不随仓打包 venv。

## 开发约定

- 三条不变式：规则只住在技能脚本里（插件零判定，[ADR-0001](docs/adr/0001-rules-live-in-parser-skills.md)）；技能可独立拷走；草稿不是产物，应用才落盘。
- 只搬业务交互面，不搬管理台、审计、多租户（[ADR-0002](docs/adr/0002-business-interaction-surface.md)）。
- 工作项在 GitHub Issues，见 `AGENTS.md` 与 `docs/agents/`。

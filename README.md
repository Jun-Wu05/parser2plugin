# parser2plugin

把 toolswithagent v2 工作台的**业务交互面**（标准字段映射表、事件标注确认表、草稿与应用）搬进 DSH 会话的插件，判定与写回仍由 `parser-skills` 的 Python 脚本承担。

## 技能的唯一源

**本仓 `skills/parser-skills/` 是 `parser-skills` 技能的唯一权威来源。**

`D:\Agent\agent2skill` 已**冻结只读**：它的 `skills/`、`tests/`、`testdata/`、`docs/research/` 已整体迁入本仓（见 [ADR-0003](docs/adr/0003-skills-source-of-truth.md)），此后技能的任何改动只在本仓发生。`agent2skill` 保留为历史快照，不再接受改动；仍在使用它的地方会拿到旧版本，这是自觉接受的代价。

别处要用这个技能，直接从本仓 `skills/parser-skills/` 目录拷走——它是自包含目录，不依赖本仓其它部分。

## 目录

```
package.json              插件包声明（dsh.bundle.patch + dsh.client）
cordis.patch.yml          bundle 层：把插件自己插进 profile 的插件树
lib/index.js              host 半：向工具注册表交 parser_mapping_review，向技能注册表挂随包提供方，挂 /api/p2p 草稿通道
lib/skills.js             随包技能提供方：把 skills/parser-skills 贡献进 ctx.skills
lib/mapping-review.js     标准字段映射表的表模型组装：读两份技能产物（映射后 + 候选），零判定；#10 增事件标注事实块
lib/event-catalog.js      #10 事件目录读取器：从技能 _shared/event_binding.py 提取 22 分类与级别联动（单一事实源，不复制）
lib/standard-names.js     标准字段目录资产的展示级反查（英文别名 → 中文名，读技能自带 标准字段.txt）
lib/draft.js              草稿服务：纯内存 Map，带幂等键的操作集 + 单调版本号，按产物基准键控
lib/apply.js              应用编排：草稿按子规则分组展开成 mapping_adjust.py 调用（链式衔接），#10 事件段（field-adjust 删+加）接续同链；脚本结论翻译回行级结果；#9 降级回传变更集与 CLI 命令清单
lib/executor.js           命令执行接缝：定位随包技能脚本、起解释器、收 stdout JSON（跨脚本族，#10 复用）
lib/preflight.js          #9 三级探测：探解释器 → 探 openpyxl → 离线装包内 wheel，结论缓存进 host 进程
lib/rpc.js                RPC 通道：connection.fetch.register 挂 /api/p2p 精确路由，信封与端点分发（deck 先例同款；#9 增 env.status 端点）
lib/client.js             client 半：tool.call.toolview 摘要卡片 + conversation.input.dock 胶囊 + sidebar.right.pane.tab 右栏页签内容体（#13 直达三入口）+ shell.overlay 宽表模态与替换确认卡（含行级编辑与草稿接线、#9 环境状态 chip 与降级命令横幅、#10 字段映射/事件标注双页签、#13 跃迁探测与会话级表记忆）
test/                     插件 seam 测试（node --test 单元层，零依赖；fixtures/ 是产物样例）
  e2e/                    #11 端到端 seam（vitest + 官方 SlotTestRuntime；需 npm install）
vendor/                   #9 随包 wheel：openpyxl 与 et_xmlfile（纯 py 跨平台，--no-index 可离线安装）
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

一条命令跑全部三段（技能回归 + 插件单元 + 端到端 seam）：

```
npm run test:all
```

当前基线：**node --test 181 passed + vitest e2e 19 passed + pytest 640 passed**。跑插件测试与 e2e 需要 PATH 上有 `python`（部分切片真跑技能脚本）。

技能回归：

```
python -m pytest tests -q
```

Python 3.11，pytest 8.3.5，**640 passed**。技能脚本与测试按相对路径定位仓库根（`tests/` 与 `skills/` 必须同级），所以直接在本仓根执行即可，无需安装或设置 `PYTHONPATH`。

插件 seam（单元层，零依赖）：

```
npm test          # 等价于 node --test --test-isolation=none "test/*.test.mjs"
```

当前 **181 passed**（plugin 62 + preflight 9 + mapping-review 21 + event-catalog 6 + skills 10 + draft 14 + rpc 13 + apply 33 + executor 13，随切片增长）。用 `--test-isolation=none` 是因为默认隔离会给每个测试文件开子进程，带管道的 stdio 在受限环境里会被拒（`spawn EPERM`）。`test/executor.test.mjs` 与 `test/apply.test.mjs` 的垂直切片会真实启动 Python 跑 `mapping_adjust.py`（fixture 写系统临时目录，跑完清理），`test/executor.test.mjs` 的 #10 切片同样真跑 `delete_fields.py` / `add_fields.py`（事件标注两步链）并核对落盘产物，`test/preflight.test.mjs` 的真机切片会真实探测本机解释器并把包内 wheel 离线装进临时目录，`test/executor.test.mjs` 的 #9/#10 切片会把降级命令逐条经真实 shell 跑出与正常应用逐字等价的终产物——所以跑插件测试也需要 PATH 上有 `python`。

插件边界端到端 seam（#11，需先 `npm install` 装 devDependencies）：

```
npm run test:e2e  # vitest run --config test/e2e/vitest.config.mts
```

当前 **19 passed**。形态照 DSH 官方工具视图测试的先例：`@deepseek-ai/dsh-client-test-runtime`（SlotTestRuntime：真实 Cordis Context + 真实 SlotRegistry + 真实 React 渲染，jsdom），挂真实 ui-conversation / ui-chat / ui-tool 三包，把本插件两半 mount 上同一 ctx（host 半经真实 apply 装配；client 半是 `lib/client.js` 工厂产物），connection 测试桥把 client 的 `rpc.call('/api','p2p')` 直通 host 半的 routeFetch（信封解析与端点分发全真，传输进程内），技能脚本按真实链路执行并断言落盘产物。devDependencies 是开发期事实，不随包发行（`files` 清单只有 lib/skills/vendor）。

技能唯一的第三方依赖是 `openpyxl`（4 处延迟导入），插件零运行时依赖，都不随仓打包 venv/node_modules；openpyxl 及其运行依赖 et_xmlfile 的 wheel 随包带在 `vendor/`（#9，纯 py 跨平台），缺依赖时可 `--no-index` 离线安装。

## 插件

装进某个 profile（本例是 `web`）：

```
dsh plugin --profile web add <本仓路径>
```

一条命令就够：包在 `package.json` 里声明了 `dsh.bundle.patch`，CLI 会把它记进 `dsh.profile.bundles`，启动器随后叠放 `cordis.patch.yml`。卸载 `dsh plugin --profile web remove parser2plugin` 后合成树里不留任何条目。

两点必须知道：

- **新装的 bundle 要重启宿主进程才进组合**。`patchReload: live` 只管 profile 自己的用户 patch 文件，不管新装的包。
- **client 半要刷新页面才进启动图**。刷新之后本插件的改动才能靠重写 `lib/client.js` 触发热替换。

当前状态：`parser_mapping_review` 已接真实数据（#5 只读版 + #6 草稿版 + #7 应用版 + #8 替换确认版 + #9 离线依赖与降级版 + #10 事件标注确认表 + #12 模态化）——agent 传「映射后产物 + 候选 JSON」两份路径与产物形态（subrules/config），host 半直接读文件组装表模型（不做判定、不执行脚本、不写产物）：对话里出摘要行（前 5 行映射 + 未匹配数），点「展开表格」以**模态置顶弹出**宽面板（`shell.overlay` 全局面板层；Esc 渐进关闭、背景点击忽略；关闭可重开、草稿不丢）——子规则页签、搜索、状态筛选、分页、样例展开（值 + 计数 + 来源）、匹配依据五档白话与图例。#6 起宽面板可编辑：行内改判（标准字段下拉可检索、中英文名互通，目标侧的专属链路字段已滤出下拉）与清除即时计入草稿（host 内存服务，跨页面刷新恢复），面板显示草稿版本与已改行数、可整份丢弃；带值映射的行改判禁用并指路枚举取消值映射；置顶灰区按固定顺序展示事件名称/事件级别/日志类型/威胁类型的子规则值与专属链路原因（术语见 GLOSSARY「专属链路字段」）。#7 起草稿可应用：点「应用草稿」经 `/api/p2p` 的 `draft.apply` 端点进 host 半应用服务，展开成真实 `mapping_adjust.py` 调用（多子规则链式衔接，中间产物走系统临时目录，末次按技能缺省命名落 `<输入名>_归属调整.json` + Base64 导出，旧产物不变）；成功后草稿自动丢弃并显示两个产物路径；被脚本拒绝时整体不写、草稿保留、出错行标红并给错误码对应的去处文案（判定全在技能，插件只翻译）。#8 起替换冲突两步落地：下拉里被占用的目标带「已被占用」徽标（title 点名占用者），选中弹全局面板层（`shell.overlay`）替换确认卡，写清「谁的归属会变成未映射」；确认后自动落成「清占用者 + 设新目标」两条草稿操作，应用时按「先清除、后设置」两段式展开成链上两次脚本调用（技能占用守卫按调整前状态评估、同批 clear 不解锁——两步必须拆开）；取消则零写入。占用预判是 UI 供能性镜像（跨子规则全局、first-wins、同名放行，逐点对齐技能 `collect_existing_occupants`），真裁决仍在技能，镜像一致性由源码形状钉死测试把守。草稿通道走 `/api/p2p`（deck 插件同款 connection.fetch.register 精确路由），通道挂不上时面板降级只读。#9 起运行环境三级探测（`lib/preflight.js`，首次需要时触发——面板打开拉取环境状态或首次应用草稿前，结论缓存进 host 进程）：探解释器（python/python3/py，可设 `PARSER2PLUGIN_PYTHON` 覆盖）→ 探 openpyxl → 缺则从包内 `vendor/` 离线装 wheel（`--no-index`，无网络可装；向选定的解释器环境安装，仅缺才装，受管环境 PEP 668 的兜底去处见指引文案）——面板草稿栏右端常驻环境状态 chip（`env.status` 端点）：全绿亮明解释器版本、缺依赖黄点注明「应用不受影响」并带离线安装指引（title）、缺解释器红点注明「应用将降级」并带安装指引；缺解释器时点「应用草稿」零执行直接降级，回传变更集与逐条 CLI 命令（与正常应用同一编排：两段式 + 链式衔接，中间产物落原产物旁 `链式_N_归属调整.json`，末次显式落技能缺省终名），横幅里整条可见、一键复制——贴回对话让 agent 代跑或自己按序执行，技能独立可用（应用链路不依赖 openpyxl，探针实证）。#10 起宽面板带「字段映射 / 事件标注」双页签：事件标注页签是独立视图（每条子规则一行——事件名称、联动事件级别（只展示不可单独改）、已标注/待人工确认状态），22 分类名单与级别联动从技能 `_shared/event_binding.py` 单一事实源读取（`lib/event-catalog.js`，插件不复制绑定表，钉死测试把守）；「待人工确认」覆盖判定失败（宁缺勿错未写入）与名单外残留值（原值如实展示），补判与改标注都从分组下拉选名落草稿（与字段改动同一份草稿、同一个「应用草稿」——两次独立应用会互相覆盖，必须一次应用出一份终产物）；应用时事件段走 field-adjust 脚本族接在字段段之后：逐子规则「先删绑定对（`delete_fields.py`，联动删事件名称+事件级别）、再重新标注（`add_fields.py`，联动写级别）」，终产物按技能缺省命名落 `<输入名>_修改后.json` + Base64 导出；灰区事件名称旁有「去标注」跳转按钮（灰区保持只读）；事件标注页签置顶 ⚠️ 明示「重新执行字段映射会重判并覆盖补判结果」。技能已随包发行：装完插件 agent 即可用 `skill` 工具加载 `parser-skills`（`lib/skills.js`），本地技能目录（`.dsh/skills` 等）按平台优先级遮蔽随包版本。

## 开发约定

- 三条不变式：规则只住在技能脚本里（插件零判定，[ADR-0001](docs/adr/0001-rules-live-in-parser-skills.md)）；技能可独立拷走；草稿不是产物，应用才落盘。
- 只搬业务交互面，不搬管理台、审计、多租户（[ADR-0002](docs/adr/0002-business-interaction-surface.md)）。
- 工作项在 GitHub Issues，见 `AGENTS.md` 与 `docs/agents/`。

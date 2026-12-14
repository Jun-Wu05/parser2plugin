# 本仓是 parser-skills 的唯一源，agent2skill 冻结只读

Status: accepted

`agent2skill` 的 `skills/`、`tests/`、`testdata/`、`docs/research/` 整体迁入本仓，作为技能的新版本；此后技能的改动只在本仓发生，`agent2skill` 保留为历史快照、不再接受改动。插件与技能同包发行：构建期把 `skills/parser-skills/**` 打进包，运行时用 `ctx.skills.registerProvider()` 贡献，`resourceBase` 指向包内目录，Python 脚本与资产随包解析。

## Consequences

- 一个仓库同时承载 TS 插件与 Python 技能，两套测试各行其道（vitest / pytest），技能回归成为本仓的完成门槛。
- 不再需要跨仓同步与 digest 校验；代价是失去了"技能在别处独立演进"的可能，本仓评审即技能评审。
- 别处要用技能，从本仓 `skills/` 目录拷走——`parser-skills` 本身是自包含目录，不依赖本仓其它部分。
- `agent2skill` 若日后仍有人在用，会拿到旧版本；这是自觉接受的代价。

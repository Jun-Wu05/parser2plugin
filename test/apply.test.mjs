/**
 * #7：应用编排（lib/apply.js）的公开面。
 *
 * seam（票 #7 定案评论，2026-12-17 与用户逐条确认）：
 * - 通路：RPC 端点 draft.apply，host 半命令执行接缝执行真实 mapping_adjust.py；
 * - 编排：草稿 ops 按子规则分组，每子规则一次调用（--target 收窄防跨子规则
 *   误伤；--target 按 entity.name 精确寻址，两种 kind 的行都带 name）；
 * - 成功：自动丢弃草稿 + 回传脚本落的两个产物路径（命名完全由技能承担）；
 * - 被拒：草稿原样保留、整体不写；按错误 message 中出现的草稿字段名映射回行
 *   标红，匹配不到整批标红；code→去处文案表放插件（翻译不判定）。
 *
 * 编排与错误映射是纯函数，先在这里测；执行接缝（真脚本）在 test/executor.test.mjs，
 * apply 服务把两者串起来后在本文件后半测（runner 注入假桩）。
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

import { planCalls, planEventCalls, mapRejection, createApplyService } from '../lib/apply.js'
import { bundledSkillPath } from '../lib/executor.js'
import { createDraftService } from '../lib/draft.js'

test('planCalls：多子规则按首现顺序各成一次调用（--target 一对一收窄）', () => {
  const ops = [
    { subrule: '规则B', field: 'user_id', action: 'set', standard: '用户ID' },
    { subrule: '规则A', field: 'dst_ip', action: 'set', standard: '目的地址' },
  ]
  assert.deepEqual(planCalls(ops), [
    { target: '规则B', sets: [{ field: 'user_id', standard: '用户ID' }], clears: [] },
    { target: '规则A', sets: [{ field: 'dst_ip', standard: '目的地址' }], clears: [] },
  ])
})

test('planCalls：空草稿 → 空计划（一次脚本调用都不发生）', () => {
  assert.deepEqual(planCalls([]), [])
})

// ---------- #8：两段式展开（全部 clear 调用在前、全部 set 调用在后） ----------
//
// 技能硬约束（mapping_schema.md §6）：占用按调整前状态评估、同批 clear
// 不解锁——同一条命令里的 clear+set 挤在一起，set 的目标若恰好是被清
// 占用者就必被拒。规格（issue #1 草稿模型）：「应用 = 按『先清除、后
// 设置』的确定顺序展开成一次或多次脚本调用」。因此混合草稿必须拆成
// 链上多次调用：clear 段全部执行完，set 段才按累积后的状态评估占用。

test('#8 planCalls：混合草稿拆两段——clear 段在前、set 段在后，段内按首现顺序', () => {
  const ops = [
    { subrule: '规则A', field: 'dst_ip', action: 'set', standard: '目的地址' },
    { subrule: '规则B', field: 'user', action: 'clear' },
    { subrule: '规则A', field: 'old_field', action: 'clear' },
  ]
  assert.deepEqual(planCalls(ops), [
    // 第一段：只带 clear 的调用（段内按首现：user 先于 old_field 入草稿）
    { target: '规则B', sets: [], clears: ['user'] },
    { target: '规则A', sets: [], clears: ['old_field'] },
    // 第二段：只带 set 的调用
    { target: '规则A', sets: [{ field: 'dst_ip', standard: '目的地址' }], clears: [] },
  ])
})

test('#8 planCalls：纯 set / 纯 clear 草稿保持单段（快路径不变，无谓不多拆）', () => {
  assert.deepEqual(
    planCalls([
      { subrule: '规则A', field: 'src_ip', action: 'set', standard: '源地址' },
      { subrule: '规则A', field: 'dst_ip', action: 'set', standard: '目的地址' },
    ]),
    [{ target: '规则A', sets: [{ field: 'src_ip', standard: '源地址' }, { field: 'dst_ip', standard: '目的地址' }], clears: [] }],
  )
  assert.deepEqual(
    planCalls([
      { subrule: '规则A', field: 'src_ip', action: 'clear' },
      { subrule: '规则A', field: 'old_field', action: 'clear' },
    ]),
    [{ target: '规则A', sets: [], clears: ['src_ip', 'old_field'] }],
  )
})

test('#8 planCalls：同子规则先清后设（替换确认的产物形状）拆成两次调用', () => {
  // 替换确认落进草稿的形状：clear 占用者 + set 新目标，同一子规则。
  // 必须拆两次——同一条命令里同批 clear 不解锁，set 会被占用守卫拒绝。
  const ops = [
    { subrule: '主机登录', field: 'user', action: 'clear' },
    { subrule: '主机登录', field: 'uid', action: 'set', standard: '用户ID' },
  ]
  assert.deepEqual(planCalls(ops), [
    { target: '主机登录', sets: [], clears: ['user'] },
    { target: '主机登录', sets: [{ field: 'uid', standard: '用户ID' }], clears: [] },
  ])
})

// ---------- mapRejection：脚本错误 → 行级标红 + 去处文案 ----------

/** 一次被拒调用的草稿批（同子规则两行）。 */
const BATCH = [
  { subrule: '规则A', field: 'src_ip', action: 'set', standard: '源地址' },
  { subrule: '规则A', field: 'user_id', action: 'clear' },
]

test('mapRejection：message 点名字段 → 只标红那一行，并带去处文案', () => {
  // 技能带值映射守卫的真实 message 形状（mapping_adjust.py invalid_input）
  const rejection = { code: 'invalid_input', message: '目标「src_ip」命中的条目已带值映射（mappings）；旧值映射属旧标准字段的枚举，改判后必错配，请先取消值映射（枚举子模块的取消映射）再调整归属' }
  const result = mapRejection(rejection, BATCH)
  assert.deepEqual(result.rows, [{ subrule: '规则A', field: 'src_ip' }])
  assert.equal(typeof result.guidance, 'string')
  assert.notEqual(result.guidance, '')
})

test('mapRejection：占用拒绝按 set 的标准字段名匹配（message 不含 set 的原始字段名）', () => {
  // 技能占用守卫的真实 message 形状：只出现标准名与占用者，不出现 set 目标的原始名
  const rejection = { code: 'mapping_target_occupied', message: '标准字段「源地址」已被原始字段「other」占用；请先清除其映射标注或更换目标（占用按调整前状态评估，同一命令内的清除不会解锁）' }
  const result = mapRejection(rejection, BATCH)
  assert.deepEqual(result.rows, [{ subrule: '规则A', field: 'src_ip' }])
})

test('mapRejection：message 匹配不到任何草稿行 → 整批标红（兜底）', () => {
  const rejection = { code: 'rule_name_not_found', message: '未找到子规则: 规则X' }
  const result = mapRejection(rejection, BATCH)
  assert.deepEqual(result.rows, [
    { subrule: '规则A', field: 'src_ip' },
    { subrule: '规则A', field: 'user_id' },
  ])
})

test('mapRejection：字段名互为子串时只标真正被点名的行（uid 不因 uid_x 被误标）', () => {
  const ops = [
    { subrule: '规则A', field: 'uid', action: 'clear' },
    { subrule: '规则A', field: 'uid_x', action: 'clear' },
  ]
  // message 只点名 uid_x；uid 的唯一出现是 uid_x 的一部分，不是独立点名
  const result = mapRejection(
    { code: 'mapping_not_found', message: '目标字段「uid_x」没有可清除的归属映射标注' },
    ops,
  )
  assert.deepEqual(result.rows, [{ subrule: '规则A', field: 'uid_x' }])
})

test('mapRejection：短字段名有独立出现时不受长字段名压制（uid 独立被点名）', () => {
  const ops = [
    { subrule: '规则A', field: 'uid', action: 'clear' },
    { subrule: '规则A', field: 'uid_x', action: 'clear' },
  ]
  // message 同时独立点名两者（「uid、uid_x」清单式报错是技能 field_not_found 的真实形状）
  const result = mapRejection(
    { code: 'field_not_found', message: '未找到字段（uid、uid_x）。可用字段…' },
    ops,
  )
  assert.deepEqual(result.rows, [
    { subrule: '规则A', field: 'uid' },
    { subrule: '规则A', field: 'uid_x' },
  ])
})

test('mapRejection：已知错误码都有去处文案；未知码有兜底文案', () => {
  const known = ['invalid_input', 'reserved_field_rejected', 'mapping_target_occupied', 'field_not_found', 'field_name_ambiguous', 'mapping_not_found', 'rule_name_not_found', 'config_required', 'invalid_config']
  for (const code of known) {
    const { guidance } = mapRejection({ code, message: 'x' }, BATCH)
    assert.ok(guidance.length > 4, `错误码 ${code} 缺去处文案`)
  }
  const unknown = mapRejection({ code: 'whatever_new_code', message: 'x' }, BATCH)
  assert.ok(unknown.guidance.length > 0, '未知错误码缺兜底文案')
})

// ---------- createApplyService：草稿 → 脚本调用 → 结果 ----------

/** 测试基准（绝对路径，resolve 后不变）。 */
const BASIS = { mapped: 'D:\\tmp\\产物A_映射后.json', candidates: 'D:\\tmp\\产物A_候选.json', kind: 'subrules' }

/** 成功桩：记录每次调用的参数，回固定的成功负载。 */
function successRunner(log, output = 'D:\\tmp\\产物A_归属调整.json') {
  return async ({ args }) => {
    log.push(args)
    return {
      code: 0,
      payload: { status: 'success', output, export: 'D:\\tmp\\归属调整配置_20261217_1200.txt', sets: [], clears: [] },
    }
  }
}

test('apply 服务：纯 set 草稿 → 恰一次调用，参数含 --input/--target/--set', async () => {
  const draft = createDraftService()
  draft.edit(BASIS, { subrule: '规则A', field: 'src_ip', action: 'set', standard: '源地址' })
  draft.edit(BASIS, { subrule: '规则A', field: 'dst_ip', action: 'set', standard: '目的地址' })

  const calls = []
  const service = createApplyService({ draft, runAdjust: successRunner(calls) })
  const result = await service.apply(BASIS)

  assert.equal(result.ok, true)
  assert.equal(calls.length, 1, '单子规则纯 set 草稿必须恰好一次脚本调用')
  assert.deepEqual(calls[0], [
    '--input', 'D:\\tmp\\产物A_映射后.json',
    '--target', '规则A',
    '--set', 'src_ip=源地址',
    '--set', 'dst_ip=目的地址',
  ])
})

test('#8 apply 服务：同子规则先清后设（替换形状）→ 链上两次调用，clear 在前 set 在后', async () => {
  // 替换确认落进草稿的形状：clear 占用者 + set 新目标。两段式展开为
  // 链上两次调用——第一次清（中间产物进临时目录、不出 Base64），第二次
  // 以第一次的输出为输入设新目标（占用按累积状态评估，已释放即通过）。
  const draft = createDraftService()
  draft.edit(BASIS, { subrule: '规则A', field: 'user', action: 'clear' })
  draft.edit(BASIS, { subrule: '规则A', field: 'uid', action: 'set', standard: '用户ID' })

  const calls = []
  const tempDirs = []
  const runAdjust = async ({ args }) => {
    calls.push(args)
    const outputIndex = args.indexOf('--output')
    const output = outputIndex >= 0 ? args[outputIndex + 1] : 'D:\\tmp\\产物A_归属调整.json'
    if (calls.length === 1) tempDirs.push(dirname(output))
    const first = calls.length === 1
    return {
      code: 0,
      payload: {
        status: 'success',
        output,
        export: 'D:\\tmp\\归属调整配置_20261217_1200.txt',
        sets: first ? [] : [{ field: 'uid', standard: '用户ID', changed: 1, unchanged: 0, previous_values: [] }],
        clears: first ? [{ field: 'user', cleared: 1, skipped: 0, previous_values: [] }] : [],
      },
    }
  }
  const service = createApplyService({ draft, runAdjust })
  const result = await service.apply(BASIS)

  assert.equal(result.ok, true)
  assert.equal(calls.length, 2, '替换形状必须拆成链上两次调用')
  // 第一次：clear，中间产物进临时目录不出 Base64
  assert.deepEqual(calls[0].slice(0, calls[0].indexOf('--output')), [
    '--input', 'D:\\tmp\\产物A_映射后.json',
    '--target', '规则A',
    '--clear', 'user',
  ])
  assert.ok(calls[0].includes('--no-export'))
  const tempOutput = calls[0][calls[0].indexOf('--output') + 1]
  assert.ok(tempOutput.includes('_归属调整'), '中间产物也走归属调整命名（链式输入兼容）')
  // 第二次：set，输入是第一次的输出，显式 --output 按技能缺省命名
  assert.equal(calls[1][calls[1].indexOf('--input') + 1], tempOutput)
  assert.equal(calls[1][calls[1].indexOf('--target') + 1], '规则A')
  assert.equal(calls[1][calls[1].indexOf('--output') + 1], 'D:\\tmp\\产物A_映射后_归属调整.json')
  assert.ok(!calls[1].includes('--no-export'), '末次调用要出 Base64 导出')
  // 成功后：临时目录清干净、草稿丢弃、聚合明细回传
  for (const dir of tempDirs) assert.equal(existsSync(dir), false, `临时目录未清理: ${dir}`)
  assert.deepEqual(draft.get(BASIS), { version: 0, ops: [] })
  assert.equal(result.sets.length, 1)
  assert.equal(result.clears.length, 1)
})

test('apply 服务：成功后该基准的草稿自动丢弃（get 回 v0 空）', async () => {
  const draft = createDraftService()
  draft.edit(BASIS, { subrule: '规则A', field: 'src_ip', action: 'set', standard: '源地址' })

  const service = createApplyService({ draft, runAdjust: successRunner([]) })
  await service.apply(BASIS)

  assert.deepEqual(draft.get(BASIS), { version: 0, ops: [] })
})

test('apply 服务：空草稿 → 不起脚本，draft-empty 错误结果', async () => {
  const draft = createDraftService()
  const calls = []
  const service = createApplyService({ draft, runAdjust: successRunner(calls) })
  const result = await service.apply(BASIS)

  assert.equal(result.ok, false)
  assert.equal(result.code, 'draft-empty')
  assert.equal(calls.length, 0)
})

test('apply 服务：多子规则 → 链式衔接，中间产物走临时目录且 --no-export，末次显式 --output 按技能命名约定', async () => {
  const draft = createDraftService()
  draft.edit(BASIS, { subrule: '规则B', field: 'src_ip', action: 'clear' })
  draft.edit(BASIS, { subrule: '规则A', field: 'dst_ip', action: 'set', standard: '目的地址' })

  const calls = []
  const tempDirs = []
  const runAdjust = async ({ args }) => {
    calls.push(args)
    const outputIndex = args.indexOf('--output')
    const output = outputIndex >= 0 ? args[outputIndex + 1] : 'D:\\tmp\\产物A_归属调整.json'
    if (calls.length === 1) tempDirs.push(dirname(output))
    const first = calls.length === 1
    return {
      code: 0,
      payload: {
        status: 'success',
        output,
        export: 'D:\\tmp\\归属调整配置_20261217_1201.txt',
        // 首调用只有 规则B 的 clear，末调用只有 规则A 的 set（真实语义）
        sets: first ? [] : [{ field: 'dst_ip', standard: '目的地址', changed: 1, unchanged: 0, previous_values: [] }],
        clears: first ? [{ field: 'src_ip', cleared: 1, skipped: 0, previous_values: [] }] : [],
      },
    }
  }
  const service = createApplyService({ draft, runAdjust })
  const result = await service.apply(BASIS)

  assert.equal(result.ok, true)
  assert.equal(calls.length, 2, '两个子规则各一次调用')
  // 第一次：输入是原产物，输出进临时目录，不出 Base64 导出
  assert.equal(calls[0][calls[0].indexOf('--input') + 1], 'D:\\tmp\\产物A_映射后.json')
  assert.equal(calls[0][calls[0].indexOf('--target') + 1], '规则B')
  assert.ok(calls[0].includes('--no-export'))
  const tempOutput = calls[0][calls[0].indexOf('--output') + 1]
  assert.ok(tempOutput.includes('_归属调整'), '中间产物也走归属调整命名（链式输入兼容）')
  // 第二次：输入是第一次的输出，输出按技能缺省命名约定（同目录 + stem 后缀）
  assert.equal(calls[1][calls[1].indexOf('--input') + 1], tempOutput)
  assert.equal(calls[1][calls[1].indexOf('--target') + 1], '规则A')
  assert.equal(calls[1][calls[1].indexOf('--output') + 1], 'D:\\tmp\\产物A_映射后_归属调整.json')
  assert.ok(!calls[1].includes('--no-export'), '末次调用要出 Base64 导出')
  // 成功后：临时目录清干净、草稿丢弃、聚合明细回传
  for (const dir of tempDirs) assert.equal(existsSync(dir), false, `临时目录未清理: ${dir}`)
  assert.deepEqual(draft.get(BASIS), { version: 0, ops: [] })
  assert.equal(result.output, 'D:\\tmp\\产物A_映射后_归属调整.json')
  assert.equal(result.sets.length, 1)
  assert.equal(result.clears.length, 1)
})

// ---------- apply 服务：失败路径（被拒 / 接缝不可用） ----------

/** 拒绝桩：返回技能错误负载的真实形状。 */
function rejectingRunner(rejection) {
  return async () => ({ code: 1, payload: { status: 'error', ...rejection }, stderr: '' })
}

test('apply 服务：脚本拒绝 → 草稿原样保留、行级标红带去处，不起 discard', async () => {
  const draft = createDraftService()
  draft.edit(BASIS, { subrule: '规则A', field: 'src_ip', action: 'clear' })
  const before = draft.get(BASIS)

  const service = createApplyService({
    draft,
    runAdjust: rejectingRunner({ code: 'mapping_not_found', message: '目标字段「src_ip」没有可清除的归属映射标注（field 为空；若要取消值映射请用枚举子模块的取消映射）' }),
  })
  const result = await service.apply(BASIS)

  assert.equal(result.ok, false)
  assert.equal(result.code, 'mapping_not_found')
  assert.ok(result.message.includes('src_ip'))
  assert.deepEqual(result.rows, [{ subrule: '规则A', field: 'src_ip' }])
  assert.ok(result.guidance.length > 0)
  assert.deepEqual(draft.get(BASIS), before, '被拒后草稿必须原样保留')
})

test('apply 服务：多子规则第二次被拒 → 只标被拒批的行，临时目录清干净，草稿保留', async () => {
  const draft = createDraftService()
  draft.edit(BASIS, { subrule: '规则B', field: 'src_ip', action: 'clear' })
  draft.edit(BASIS, { subrule: '规则A', field: 'dst_ip', action: 'set', standard: '目的地址' })
  const before = draft.get(BASIS)

  const tempDirs = []
  const runAdjust = async ({ args }) => {
    const outputIndex = args.indexOf('--output')
    if (outputIndex >= 0) tempDirs.push(dirname(args[outputIndex + 1]))
    // 第一次（规则B）成功；第二次（规则A）占用拒绝
    if (args[args.indexOf('--target') + 1] === '规则B') {
      return { code: 0, payload: { status: 'success', output: args[outputIndex + 1], export: '', sets: [], clears: [] } }
    }
    return {
      code: 1,
      payload: { status: 'error', code: 'mapping_target_occupied', message: '标准字段「目的地址」已被原始字段「other」占用；请先清除其映射标注或更换目标（占用按调整前状态评估，同一命令内的清除不会解锁）' },
      stderr: '',
    }
  }
  const service = createApplyService({ draft, runAdjust })
  const result = await service.apply(BASIS)

  assert.equal(result.ok, false)
  assert.equal(result.code, 'mapping_target_occupied')
  // 只标被拒批（规则A 的 dst_ip），不动已成功又被回滚的 规则B 行
  assert.deepEqual(result.rows, [{ subrule: '规则A', field: 'dst_ip' }])
  // 中间产物与临时目录必须清干净（整体不写：正式产物从未被碰）
  for (const dir of tempDirs) assert.equal(existsSync(dir), false, `临时目录未清理: ${dir}`)
  assert.deepEqual(draft.get(BASIS), before, '被拒后草稿必须原样保留')
})

test('apply 服务：执行接缝抛错（解释器不可用）→ executor-unavailable、全部行标红、草稿保留', async () => {
  const draft = createDraftService()
  draft.edit(BASIS, { subrule: '规则A', field: 'src_ip', action: 'set', standard: '源地址' })
  const before = draft.get(BASIS)

  const service = createApplyService({
    draft,
    runAdjust: async () => { throw new Error('[parser2plugin] 脚本无法启动（解释器: python）: ENOENT') },
  })
  const result = await service.apply(BASIS)

  assert.equal(result.ok, false)
  assert.equal(result.code, 'executor-unavailable')
  assert.deepEqual(result.rows, [{ subrule: '规则A', field: 'src_ip' }])
  assert.deepEqual(draft.get(BASIS), before)
})

// ---------- #9：降级回传（变更集 + CLI 命令清单） ----------
//
// 票 #9 验收「不可用时工具降级为回传变更集，agent 可继续走命令行」：
// 执行器不可用时，apply 的拒绝结果除了错误说明，还带：
// - changeset：草稿操作原样（变更集，agent 走命令路的事实依据）；
// - commands：与正常应用同一编排（两段式 + 链式衔接）的逐条 CLI 命令——
//   多次调用时上一步输出是下一步输入；中间产物落在原产物旁
//   （链式_N_归属调整.json，--no-export），末次显式 --output 落技能
//   缺省终名——复制即可按序执行（agent 代跑或终端手跑）。

/** 降级命令里的脚本绝对路径（与实现共享同一锚点常量；结构断言用字面量）。 */
const ADJUST = bundledSkillPath('field-mapping/scripts/mapping_adjust.py')

test('#9 apply 服务：接缝不可用 → 拒绝结果带变更集与 CLI 命令（单次调用：显式终名、无中间产物）', async () => {
  const draft = createDraftService()
  draft.edit(BASIS, { subrule: '规则A', field: 'src_ip', action: 'set', standard: '源地址' })

  const service = createApplyService({
    draft,
    runAdjust: async () => { throw new Error('[parser2plugin] 脚本无法启动（解释器: python）: ENOENT') },
  })
  const result = await service.apply(BASIS)

  assert.equal(result.ok, false)
  assert.equal(result.code, 'executor-unavailable')
  assert.deepEqual(result.changeset, [
    { subrule: '规则A', field: 'src_ip', action: 'set', standard: '源地址' },
  ])
  assert.deepEqual(result.commands, [
    `python "${ADJUST}" --input "D:\\tmp\\产物A_映射后.json" --target "规则A" --set "src_ip=源地址" --output "D:\\tmp\\产物A_映射后_归属调整.json"`,
  ])
})

test('#9 apply 服务：两段式草稿的降级命令按链式衔接展开（clear 段产物是 set 段输入）', async () => {
  const draft = createDraftService()
  draft.edit(BASIS, { subrule: '规则A', field: 'user_id', action: 'clear' })
  draft.edit(BASIS, { subrule: '规则A', field: 'src_ip', action: 'set', standard: '源地址' })

  const service = createApplyService({
    draft,
    runAdjust: async () => { throw new Error('[parser2plugin] 脚本无法启动（解释器: python）: ENOENT') },
  })
  const result = await service.apply(BASIS)

  assert.equal(result.ok, false)
  assert.equal(result.code, 'executor-unavailable')
  // 变更集：草稿操作原样
  assert.deepEqual(result.changeset, [
    { subrule: '规则A', field: 'user_id', action: 'clear' },
    { subrule: '规则A', field: 'src_ip', action: 'set', standard: '源地址' },
  ])
  // 命令：clear 段先跑（中间产物 链式_1，--no-export），set 段吃它的输出，
  // 末次显式落技能缺省终名——两条都必须能直接复制执行
  assert.deepEqual(result.commands, [
    `python "${ADJUST}" --input "D:\\tmp\\产物A_映射后.json" --target "规则A" --clear "user_id" --output "D:\\tmp\\链式_1_归属调整.json" --no-export`,
    `python "${ADJUST}" --input "D:\\tmp\\链式_1_归属调整.json" --target "规则A" --set "src_ip=源地址" --output "D:\\tmp\\产物A_映射后_归属调整.json"`,
  ])
})

test('#9 apply 服务：三次调用的降级命令按链式序号展开（链式_1 → 链式_2 → 终名）', async () => {
  const draft = createDraftService()
  draft.edit(BASIS, { subrule: '规则B', field: 'user', action: 'clear' })
  draft.edit(BASIS, { subrule: '规则A', field: 'old_field', action: 'clear' })
  draft.edit(BASIS, { subrule: '规则A', field: 'uid', action: 'set', standard: '用户ID' })

  const service = createApplyService({
    draft,
    runAdjust: async () => { throw new Error('[parser2plugin] 脚本无法启动（解释器: python）: ENOENT') },
  })
  const result = await service.apply(BASIS)

  assert.equal(result.ok, false)
  assert.equal(result.code, 'executor-unavailable')
  assert.deepEqual(result.commands, [
    `python "${ADJUST}" --input "D:\\tmp\\产物A_映射后.json" --target "规则B" --clear "user" --output "D:\\tmp\\链式_1_归属调整.json" --no-export`,
    `python "${ADJUST}" --input "D:\\tmp\\链式_1_归属调整.json" --target "规则A" --clear "old_field" --output "D:\\tmp\\链式_2_归属调整.json" --no-export`,
    `python "${ADJUST}" --input "D:\\tmp\\链式_2_归属调整.json" --target "规则A" --set "uid=用户ID" --output "D:\\tmp\\产物A_映射后_归属调整.json"`,
  ])
})

test('#9 apply 服务：preflight 判缺解释器 → 不试执行直接降级，guidance 用探测结论，runAdjust 零调用', async () => {
  const draft = createDraftService()
  draft.edit(BASIS, { subrule: '规则A', field: 'src_ip', action: 'set', standard: '源地址' })
  const before = draft.get(BASIS)

  let runCalls = 0
  const service = createApplyService({
    draft,
    runAdjust: async () => { runCalls += 1; return { code: 0, payload: { status: 'success' }, stderr: '' } },
    preflight: { check: async () => ({ status: 'missing-interpreter', guidance: '安装 Python 3.11+ 后重启宿主即可恢复' }) },
  })
  const result = await service.apply(BASIS)

  assert.equal(result.ok, false)
  assert.equal(result.code, 'executor-unavailable')
  assert.equal(runCalls, 0, '缺解释器时不该盲目试执行')
  assert.equal(result.guidance, '安装 Python 3.11+ 后重启宿主即可恢复')
  assert.deepEqual(result.changeset, [{ subrule: '规则A', field: 'src_ip', action: 'set', standard: '源地址' }])
  assert.equal(result.commands.length, 1)
  assert.deepEqual(draft.get(BASIS), before, '降级不丢草稿')
})

test('#9 apply 服务：preflight 判缺依赖 → 照常执行（应用链路不依赖 openpyxl，探针实证）', async () => {
  const draft = createDraftService()
  draft.edit(BASIS, { subrule: '规则A', field: 'src_ip', action: 'set', standard: '源地址' })

  const service = createApplyService({
    draft,
    runAdjust: successRunner([]),
    preflight: { check: async () => ({ status: 'missing-dependency', interpreter: 'python3', guidance: 'pip install openpyxl' }) },
  })
  const result = await service.apply(BASIS)

  assert.equal(result.ok, true, '缺依赖不是缺解释器——应用链路不需要 openpyxl，必须照常落盘')
})

test('#9 apply 服务：preflight 选中的解释器传给执行接缝', async () => {
  const draft = createDraftService()
  draft.edit(BASIS, { subrule: '规则A', field: 'src_ip', action: 'set', standard: '源地址' })

  const seen = []
  const service = createApplyService({
    draft,
    runAdjust: async (options) => { seen.push(options.interpreter); return { code: 0, payload: { status: 'success', output: 'x', export: '' }, stderr: '' } },
    preflight: { check: async () => ({ status: 'ok', interpreter: 'python3', version: '3.11.7' }) },
  })
  await service.apply(BASIS)
  assert.deepEqual(seen, ['python3'])
})

test('#9 apply 服务：正常路径与脚本拒绝路径不产生降级载荷（变更集/命令只在接缝故障时给）', async () => {
  // 成功路径
  const draft = createDraftService()
  draft.edit(BASIS, { subrule: '规则A', field: 'src_ip', action: 'set', standard: '源地址' })
  const okService = createApplyService({
    draft,
    runAdjust: async () => ({ code: 0, payload: { status: 'success', output: 'x.json', export: '', sets: [], clears: [] }, stderr: '' }),
  })
  const okResult = await okService.apply(BASIS)
  assert.equal(okResult.ok, true)
  assert.equal(okResult.commands, undefined)
  assert.equal(okResult.changeset, undefined)

  // 脚本拒绝路径（业务拒绝 ≠ 降级）
  const draft2 = createDraftService()
  draft2.edit(BASIS, { subrule: '规则A', field: 'src_ip', action: 'clear' })
  const rejectedService = createApplyService({
    draft: draft2,
    runAdjust: rejectingRunner({ code: 'mapping_not_found', message: '目标字段「src_ip」没有可清除的归属映射标注' }),
  })
  const rejected = await rejectedService.apply(BASIS)
  assert.equal(rejected.ok, false)
  assert.equal(rejected.code, 'mapping_not_found')
  assert.equal(rejected.commands, undefined)
  assert.equal(rejected.changeset, undefined)
})

// ---------- #9 形状钉死：openpyxl 只允许延迟导入 ----------
//
// 「缺依赖不降级、照常应用」的根据是 apply 链路不 import openpyxl
// （#9 探针实证 + _shared 各模块的 openpyxl 全是函数内延迟导入）。
// 技能侧若有人把 openpyxl 提到模块顶层，缺依赖机器上 apply 会真炸而
// 插件测试全绿——本测试先红，逼着 conscious 决策（要么改回延迟导入，
// 要么推翻「缺依赖不降级」的探针结论）。

test('#9 形状钉死：技能脚本 openpyxl 一律延迟导入（顶层 import 先红）', () => {
  const skillsDir = fileURLToPath(new URL('../skills/parser-skills/', import.meta.url))
  const pyFiles = []
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === '__pycache__') continue
      const path = join(dir, entry.name)
      if (entry.isDirectory()) walk(path)
      else if (entry.name.endsWith('.py')) pyFiles.push(path)
    }
  }
  walk(skillsDir)
  assert.ok(pyFiles.length > 10, '技能 .py 文件扫描异常（找不到脚本）')

  for (const file of pyFiles) {
    const lines = readFileSync(file, 'utf8').split(/\r?\n/)
    lines.forEach((line, index) => {
      assert.ok(
        !/^(?:from|import)\s+openpyxl/.test(line),
        `${file}:${index + 1} 出现顶层 openpyxl 导入——apply「缺依赖不降级」的探针结论失效，先改延迟导入或先推翻 #9 设计`,
      )
    })
  }
})

// ---------- #10：事件段编排（field-adjust 脚本族，先删绑定对再重新标注） ----------
//
// 技能契约（field-adjust/guide.md）：修改事件名称 = delete_fields.py --fields
// 事件名称（自动联动删绑定对 事件名称+事件级别）→ add_fields.py --field
// 事件名称 --value <名>（自动联动写级别）。事件段接在字段段（mapping_adjust）
// 之后：同一份草稿一次应用、一条链、一份终产物（两次独立应用会互相覆盖）。

test('#10 planEventCalls：事件草稿 → 逐子规则 delete+add 对（先删后加）', () => {
  const ops = [
    { subrule: '告警_json_子规则', field: '事件名称', action: 'setEvent', eventName: '终端告警', prevEventName: '可疑登录' },
    { subrule: '主机登录_kv_子规则', field: '事件名称', action: 'setEvent', eventName: '登录事件' },
  ]
  assert.deepEqual(planEventCalls(ops), [
    { subrule: '告警_json_子规则', eventName: '终端告警', prevEventName: '可疑登录' },
    { subrule: '主机登录_kv_子规则', eventName: '登录事件' },
  ])
})

test('#10 planEventCalls：无事件操作 → 空计划（字段段行为完全不变）', () => {
  assert.deepEqual(planEventCalls([
    { subrule: '规则A', field: 'src_ip', action: 'set', standard: '源地址' },
  ]), [])
})

test('#10 apply 服务：纯事件草稿 → 逐子规则 delete+add 链，末次出导出、产物按技能缺省命名', async () => {
  const draft = createDraftService()
  draft.edit(BASIS, { subrule: '告警_json_子规则', field: '事件名称', action: 'setEvent', eventName: '终端告警', prevEventName: '可疑登录' })

  const calls = []
  const tempDirs = []
  const runAdjust = async ({ args }) => {
    calls.push(args)
    const outputIndex = args.indexOf('--output')
    const output = outputIndex >= 0 ? args[outputIndex + 1] : 'D:\\tmp\\产物A_修改后.json'
    if (calls.length === 1) tempDirs.push(dirname(output))
    return { code: 0, payload: { status: 'success', output, export: 'D:\\tmp\\字段调整配置_20261218_1500.txt' }, stderr: '' }
  }
  const service = createApplyService({ draft, runAdjust })
  const result = await service.apply(BASIS)

  assert.equal(result.ok, true)
  assert.equal(calls.length, 2, '单子规则事件 = delete + add 两次调用')
  // 第一次：delete（联动删绑定对），中间产物进临时目录不出 Base64
  assert.equal(calls[0][calls[0].indexOf('--input') + 1], 'D:\\tmp\\产物A_映射后.json')
  assert.equal(calls[0][calls[0].indexOf('--target') + 1], '告警_json_子规则')
  assert.equal(calls[0][calls[0].indexOf('--fields') + 1], '事件名称')
  assert.ok(calls[0].includes('--no-export'))
  const tempOutput = calls[0][calls[0].indexOf('--output') + 1]
  assert.ok(tempOutput.includes('_修改后'), 'field-adjust 中间产物走技能缺省后缀')
  // 第二次：add（联动写级别），输入是 delete 的输出，显式落终名
  assert.equal(calls[1][calls[1].indexOf('--input') + 1], tempOutput)
  assert.equal(calls[1][calls[1].indexOf('--target') + 1], '告警_json_子规则')
  assert.equal(calls[1][calls[1].indexOf('--field') + 1], '事件名称')
  assert.equal(calls[1][calls[1].indexOf('--value') + 1], '终端告警')
  assert.equal(calls[1][calls[1].indexOf('--output') + 1], 'D:\\tmp\\产物A_映射后_修改后.json')
  assert.ok(!calls[1].includes('--no-export'), '末次调用要出 Base64 导出')
  // 成功后：临时目录清干净、草稿丢弃、事件前后值回传
  for (const dir of tempDirs) assert.equal(existsSync(dir), false, `临时目录未清理: ${dir}`)
  assert.deepEqual(draft.get(BASIS), { version: 0, ops: [] })
  assert.deepEqual(result.events, [
    { subrule: '告警_json_子规则', eventName: '终端告警', prevEventName: '可疑登录' },
  ])
  assert.equal(result.output, 'D:\\tmp\\产物A_映射后_修改后.json')
})

test('#10 apply 服务：字段段 + 事件段同草稿 → 一条链：mapping_adjust 在前、field-adjust 接后', async () => {
  const draft = createDraftService()
  draft.edit(BASIS, { subrule: '规则A', field: 'src_ip', action: 'set', standard: '源地址' })
  draft.edit(BASIS, { subrule: '规则B', field: 'uid', action: 'set', standard: '用户ID' })
  draft.edit(BASIS, { subrule: '告警_json_子规则', field: '事件名称', action: 'setEvent', eventName: '终端告警', prevEventName: '可疑登录' })

  const calls = []
  const runAdjust = async ({ args, script }) => {
    calls.push({ script, args })
    const outputIndex = args.indexOf('--output')
    const output = outputIndex >= 0 ? args[outputIndex + 1]
      : (script.includes('mapping_adjust') ? 'D:\\tmp\\产物A_映射后_归属调整.json' : 'D:\\tmp\\产物A_映射后_修改后.json')
    return { code: 0, payload: { status: 'success', output, export: 'D:\\tmp\\字段调整配置_20261218_1501.txt' }, stderr: '' }
  }
  const service = createApplyService({ draft, runAdjust })
  const result = await service.apply(BASIS)

  assert.equal(result.ok, true)
  // 链形：字段段两子规则（set 段两次调用）+ 事件段两次 = 4 次
  assert.equal(calls.length, 4)
  assert.ok(calls[0].script.includes('mapping_adjust'), '字段段在前')
  assert.ok(calls[1].script.includes('mapping_adjust'), '字段段第二子规则')
  assert.ok(calls[2].script.includes('delete_fields'), '事件段 delete 在字段段之后')
  assert.ok(calls[3].script.includes('add_fields'), '事件段 add 收尾')
  // 混合链字段段全部走中间产物（--no-export），只在链末出一份终产物
  assert.ok(calls[1].args.includes('--no-export'), '有事件段时字段段末步不出导出（一次应用一份终产物）')
  // 事件段输入 = 字段段末步的真实输出（链式衔接不回原产物）
  assert.equal(calls[2].args[calls[2].args.indexOf('--input') + 1], calls[1].args[calls[1].args.indexOf('--output') + 1])
  // 成功后草稿丢弃（字段+事件一起）
  assert.deepEqual(draft.get(BASIS), { version: 0, ops: [] })
})

test('#10 apply 服务：事件段被拒 → 草稿保留、标红行是事件行（field=事件名称），字段段已跑不重放', async () => {
  const draft = createDraftService()
  draft.edit(BASIS, { subrule: '规则A', field: 'src_ip', action: 'set', standard: '源地址' })
  draft.edit(BASIS, { subrule: '告警_json_子规则', field: '事件名称', action: 'setEvent', eventName: '可疑登录', prevEventName: '' })
  const before = draft.get(BASIS)

  const calls = []
  const runAdjust = async ({ args, script }) => {
    calls.push({ script, args })
    if (script.includes('add_fields')) {
      return {
        code: 1,
        payload: { status: 'error', code: 'invalid_event_name', message: '事件名称值非法: 可疑登录（必须是 22 个合法分类名之一，见 _shared/event_binding.py）' },
        stderr: '',
      }
    }
    const outputIndex = args.indexOf('--output')
    const output = outputIndex >= 0 ? args[outputIndex + 1] : 'D:\\tmp\\产物A_映射后_归属调整.json'
    return { code: 0, payload: { status: 'success', output, export: '' }, stderr: '' }
  }
  const service = createApplyService({ draft, runAdjust })
  const result = await service.apply(BASIS)

  assert.equal(result.ok, false)
  assert.equal(result.code, 'invalid_event_name')
  // 标红行是事件行（field=事件名称）；字段段已成功不回滚不重放（旧产物不变）
  assert.deepEqual(result.rows, [{ subrule: '告警_json_子规则', field: '事件名称' }])
  assert.deepEqual(draft.get(BASIS), before, '被拒后草稿必须原样保留（含字段与事件两段）')
})

test('#10 apply 服务：纯事件草稿接缝抛错 → 降级命令含 delete+add 两条（技能可独立走命令行）', async () => {
  const draft = createDraftService()
  draft.edit(BASIS, { subrule: '告警_json_子规则', field: '事件名称', action: 'setEvent', eventName: '终端告警', prevEventName: '可疑登录' })

  const service = createApplyService({
    draft,
    runAdjust: async () => { throw new Error('[parser2plugin] 脚本无法启动（解释器: python）: ENOENT') },
  })
  const result = await service.apply(BASIS)

  assert.equal(result.ok, false)
  assert.equal(result.code, 'executor-unavailable')
  assert.equal(result.commands.length, 2)
  assert.ok(result.commands[0].includes('delete_fields.py'), '第一条是删除绑定对')
  assert.ok(result.commands[0].includes('--no-export'), '中间产物不出导出')
  assert.ok(result.commands[1].includes('add_fields.py'), '第二条是重新标注')
  assert.ok(result.commands[1].includes('--value "终端告警"'), '事件名进命令')
  assert.ok(!result.commands[1].includes('--no-export'), '末次要出导出')
})

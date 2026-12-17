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
import { existsSync } from 'node:fs'
import { dirname } from 'node:path'

import { planCalls, mapRejection, createApplyService } from '../lib/apply.js'
import { createDraftService } from '../lib/draft.js'

test('planCalls：多子规则按首现顺序各成一次调用（--target 一对一收窄）', () => {
  const ops = [
    { subrule: '规则B', field: 'src_ip', action: 'clear' },
    { subrule: '规则A', field: 'dst_ip', action: 'set', standard: '目的地址' },
    { subrule: '规则B', field: 'user_id', action: 'set', standard: '用户ID' },
  ]
  assert.deepEqual(planCalls(ops), [
    { target: '规则B', sets: [{ field: 'user_id', standard: '用户ID' }], clears: ['src_ip'] },
    { target: '规则A', sets: [{ field: 'dst_ip', standard: '目的地址' }], clears: [] },
  ])
})

test('planCalls：空草稿 → 空计划（一次脚本调用都不发生）', () => {
  assert.deepEqual(planCalls([]), [])
})

test('planCalls：单子规则的 set 与 clear 归并为一次调用，各自保插入序', () => {
  const ops = [
    { subrule: '规则A', field: 'src_ip', action: 'set', standard: '源地址', alias: 'src_address' },
    { subrule: '规则A', field: 'old_field', action: 'clear' },
    { subrule: '规则A', field: 'dst_ip', action: 'set', standard: '目的地址' },
  ]
  assert.deepEqual(planCalls(ops), [
    {
      target: '规则A',
      sets: [
        { field: 'src_ip', standard: '源地址' },
        { field: 'dst_ip', standard: '目的地址' },
      ],
      clears: ['old_field'],
    },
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

test('apply 服务：单子规则草稿 → 恰一次调用，参数含 --input/--target/--clear/--set', async () => {
  const draft = createDraftService()
  draft.edit(BASIS, { subrule: '规则A', field: 'src_ip', action: 'set', standard: '源地址' })
  draft.edit(BASIS, { subrule: '规则A', field: 'old_field', action: 'clear' })

  const calls = []
  const service = createApplyService({ draft, runAdjust: successRunner(calls) })
  const result = await service.apply(BASIS)

  assert.equal(result.ok, true)
  assert.equal(result.output, 'D:\\tmp\\产物A_归属调整.json')
  assert.equal(result.export, 'D:\\tmp\\归属调整配置_20261217_1200.txt')
  assert.equal(calls.length, 1, '单子规则草稿必须恰好一次脚本调用')
  assert.deepEqual(calls[0], [
    '--input', 'D:\\tmp\\产物A_映射后.json',
    '--target', '规则A',
    '--clear', 'old_field',
    '--set', 'src_ip=源地址',
  ])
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

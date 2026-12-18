/**
 * #7：命令执行接缝（lib/executor.js）的公开面。
 *
 * seam（票 #7 定案评论）：跨脚本族设计——脚本定位不写死映射专用（规格
 * 事件标注增补的要求，#10 复用）；执行真实 skills/parser-skills 下的脚本，
 * stdout JSON 是技能脚本的稳定契约（status/error/code/message 或
 * status/success/...），退出码非零即拒绝。
 *
 * 这里对真脚本真解释器跑（fixture 配置写临时目录，跑完清理）——
 * 「host 半能驱动技能脚本」这条接缝的最小真实观测点。
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, rmSync, existsSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { spawn } from 'node:child_process'

import { bundledSkillPath, runSkillScript } from '../lib/executor.js'
import { defaultAdjustedOutputPath, defaultModifiedOutputPath, createApplyService } from '../lib/apply.js'
import { createDraftService } from '../lib/draft.js'

/** 最小映射后产物形态（subrules kind：实体数组，normalize 扁平在顶层）。 */
function fixtureConfig() {
  return [
    {
      name: '规则A',
      parser: { name: 'kv', tab: '=', delimit: '\\s', filter: [] },
      normalize: [
        { mappings: [], field: null, sim: null, result: [], info: null, entity: null, required: false, core: null, value: null, index: 'src_ip' },
        { mappings: [], field: 'user_id', sim: true, result: [], info: null, entity: '流量', required: false, core: false, value: null, index: 'uid' },
      ],
      sample: '',
    },
  ]
}

/** 造一份 fixture 配置，返回其路径；目录登记进 cleanup。 */
function makeConfig(cleanup, name = 'fixture_映射后.json', config = fixtureConfig()) {
  const dir = mkdtempSync(join(tmpdir(), 'p2p-exec-'))
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, name)
  writeFileSync(path, JSON.stringify(config, null, 2), 'utf8')
  return path
}

/** 双子规则形态（跨子规则链式衔接用）。 */
function twoSubruleConfig() {
  const entry = (index, field = null) => ({ mappings: [], field, sim: field ? true : null, result: [], info: null, entity: field ? '用户' : null, required: false, core: field ? false : null, value: null, index })
  return [
    { name: '规则A', parser: { name: 'kv', tab: '=', delimit: '\\s', filter: [] }, normalize: [entry('src_ip'), entry('uid', 'user_id')], sample: '' },
    { name: '规则B', parser: { name: 'kv', tab: '=', delimit: '\\s', filter: [] }, normalize: [entry('host_x')], sample: '' },
  ]
}

/** #8 替换形态：user 持有 用户ID（user_id），uid 未匹配——选中 用户ID 即冲突。 */
function replaceConfig() {
  const entry = (index, field = null) => ({ mappings: [], field, sim: field ? true : null, result: [], info: null, entity: field ? '用户' : null, required: false, core: field ? false : null, value: null, index })
  return [
    { name: '主机登录', parser: { name: 'kv', tab: '=', delimit: '\\s', filter: [] }, normalize: [entry('user', 'user_id'), entry('uid')], sample: '' },
  ]
}

test('bundledSkillPath：随包技能脚本可定位（mapping_adjust.py 真实存在）', () => {
  const script = bundledSkillPath('field-mapping/scripts/mapping_adjust.py')
  assert.ok(existsSync(script), `脚本不存在: ${script}`)
  assert.ok(script.endsWith(join('skills', 'parser-skills', 'field-mapping', 'scripts', 'mapping_adjust.py')))
})

test('runSkillScript：成功路径——真脚本 set，退出码 0 + stdout JSON 摘要 + 产物落盘', async () => {
  const cleanup = []
  try {
    const config = makeConfig(cleanup)
    const { code, payload } = await runSkillScript({
      script: 'field-mapping/scripts/mapping_adjust.py',
      args: ['--input', config, '--set', 'src_ip=源地址'],
    })
    assert.equal(code, 0)
    assert.equal(payload.status, 'success')
    assert.ok(payload.output.endsWith('_归属调整.json'), `产物命名不符: ${payload.output}`)
    assert.ok(existsSync(payload.output), `产物未落盘: ${payload.output}`)
    const product = JSON.parse(readFileSync(payload.output, 'utf8'))
    assert.equal(product[0].normalize[0].field, 'src_address')
    assert.ok(payload.export, 'Base64 导出路径缺失')
  } finally {
    for (const fn of cleanup) fn()
  }
})

test('runSkillScript：拒绝路径——真脚本 clear 无可清，退出码 1 + 错误负载', async () => {
  const cleanup = []
  try {
    const config = makeConfig(cleanup)
    const { code, payload } = await runSkillScript({
      script: 'field-mapping/scripts/mapping_adjust.py',
      args: ['--input', config, '--clear', 'src_ip'],
    })
    assert.equal(code, 1)
    assert.equal(payload.status, 'error')
    assert.equal(payload.code, 'mapping_not_found')
    assert.ok(payload.message.includes('src_ip'))
  } finally {
    for (const fn of cleanup) fn()
  }
})

test('runSkillScript：解释器不可用 → reject（#9 降级的接缝面，本票只保证失败面清晰）', async () => {
  await assert.rejects(
    () => runSkillScript({
      interpreter: 'p2p-不存在的解释器-xyz',
      script: 'field-mapping/scripts/mapping_adjust.py',
      args: ['--input', 'x', '--set', 'a=源地址'],
    }),
    (error) => {
      assert.ok(typeof error.message === 'string' && error.message.length > 0)
      return true
    },
  )
})

test('命名钉死：插件算的归属调整产物路径与技能实际缺省命名逐字一致（验收第 5 条）', async () => {
  const cleanup = []
  try {
    const config = makeConfig(cleanup)
    const { payload } = await runSkillScript({
      script: 'field-mapping/scripts/mapping_adjust.py',
      args: ['--input', config, '--set', 'src_ip=源地址'],
    })
    assert.equal(payload.status, 'success')
    assert.equal(payload.output, defaultAdjustedOutputPath(config))
  } finally {
    for (const fn of cleanup) fn()
  }
})

test('垂直切片：apply 服务 + 真脚本——双子规则链式衔接，正式产物含全部改动，草稿丢弃', async () => {
  const cleanup = []
  try {
    const config = makeConfig(cleanup, 'fixture_双子规则_映射后.json', twoSubruleConfig())
    const basis = { mapped: config, candidates: join(dirname(config), 'fixture_候选.json'), kind: 'subrules' }

    const draft = createDraftService()
    draft.edit(basis, { subrule: '规则B', field: 'host_x', action: 'set', standard: '目的地址' })
    draft.edit(basis, { subrule: '规则A', field: 'src_ip', action: 'set', standard: '源地址' })
    draft.edit(basis, { subrule: '规则A', field: 'uid', action: 'clear' })

    const service = createApplyService({ draft, runAdjust: runSkillScript })
    const result = await service.apply(basis)

    assert.equal(result.ok, true, JSON.stringify(result))
    // 正式产物按技能缺省命名落在原产物旁，旧产物不变
    const finalPath = defaultAdjustedOutputPath(config)
    assert.equal(result.output, finalPath)
    assert.ok(existsSync(finalPath))
    assert.ok(existsSync(result.export), 'Base64 导出未落盘')
    const product = JSON.parse(readFileSync(finalPath, 'utf8'))
    const byRule = Object.fromEntries(product.map((entity) => [entity.name, entity.normalize]))
    assert.equal(byRule['规则A'].find((e) => e.index === 'src_ip').field, 'src_address')
    assert.equal(byRule['规则A'].find((e) => e.index === 'uid').field, null, 'uid 的清除必须生效')
    assert.equal(byRule['规则B'].find((e) => e.index === 'host_x').field, 'dst_address')
    // 成功后草稿自动丢弃
    assert.deepEqual(draft.get(basis), { version: 0, ops: [] })
  } finally {
    for (const fn of cleanup) fn()
  }
})

test('#8 垂直切片：替换两步——真脚本占用守卫下，clear 段先释放、set 段后落位', async () => {
  const cleanup = []
  try {
    const config = makeConfig(cleanup, 'fixture_替换_映射后.json', replaceConfig())
    const basis = { mapped: config, candidates: join(dirname(config), 'fixture_候选.json'), kind: 'subrules' }

    const draft = createDraftService()
    // 替换确认落进草稿的形状：清占用者 + 设新目标（同一子规则）
    draft.edit(basis, { subrule: '主机登录', field: 'user', action: 'clear' })
    draft.edit(basis, { subrule: '主机登录', field: 'uid', action: 'set', standard: '用户ID' })

    const service = createApplyService({ draft, runAdjust: runSkillScript })
    const result = await service.apply(basis)

    assert.equal(result.ok, true, JSON.stringify(result))
    const finalPath = defaultAdjustedOutputPath(config)
    assert.equal(result.output, finalPath)
    assert.ok(existsSync(finalPath), '正式产物未落盘')
    assert.ok(existsSync(result.export), 'Base64 导出未落盘')
    const product = JSON.parse(readFileSync(finalPath, 'utf8'))
    const normalize = product[0].normalize
    assert.equal(normalize.find((e) => e.index === 'user').field, null, '占用者 user 的归属必须被清除（变为未映射）')
    assert.equal(normalize.find((e) => e.index === 'uid').field, 'user_id', '新目标 uid 必须判给 用户ID')
    assert.equal(normalize.find((e) => e.index === 'uid').entity, '用户')
    // 聚合明细：clear 一步 + set 一步都回传（两段各报各的）
    assert.equal(result.clears.length, 1)
    assert.equal(result.sets.length, 1)
    assert.deepEqual(draft.get(basis), { version: 0, ops: [] })
  } finally {
    for (const fn of cleanup) fn()
  }
})

test('#8 反证：同一条命令 clear+set 被占用守卫拒（同批 clear 不解锁——两段式存在的理由，技能演进先红）', async () => {
  const cleanup = []
  try {
    const config = makeConfig(cleanup, 'fixture_替换_映射后.json', replaceConfig())
    const { code, payload } = await runSkillScript({
      script: 'field-mapping/scripts/mapping_adjust.py',
      args: ['--input', config, '--target', '主机登录', '--clear', 'user', '--set', 'uid=用户ID'],
    })
    assert.equal(code, 1)
    assert.equal(payload.status, 'error')
    assert.equal(payload.code, 'mapping_target_occupied', '技能同批 clear 不解锁的硬约束若变化，本测试先红')
    assert.ok(payload.message.includes('user'), '报错必须点名占用者（行级标红的依据）')
  } finally {
    for (const fn of cleanup) fn()
  }
})

// ---------- #9 真机：降级命令的复制即用等价性 ----------
//
// 票面「不可用时工具降级为回传变更集，agent 可继续走命令行」的全部价值
// 押在命令字符串拼装正确上——引号、中文、链式衔接，任一处错都只在用户
// 复制执行时爆。本切片把降级命令逐条经真实 shell 执行（与复制粘贴同一
// 通路），断言终产物与正常应用逐字等价。

/** 经 shell 跑一条命令行（与用户复制粘贴同一通路），带回退出码与输出。 */
function runShell(command, timeoutMs = 30_000) {
  return new Promise((resolve) => {
    const child = spawn(command, { stdio: ['ignore', 'pipe', 'pipe'], shell: true, windowsHide: true })
    let stdout = ''
    let stderr = ''
    const timer = setTimeout(() => { child.kill() }, timeoutMs)
    child.stdout.on('data', (chunk) => { stdout += chunk })
    child.stderr.on('data', (chunk) => { stderr += chunk })
    child.on('error', (error) => {
      clearTimeout(timer)
      resolve({ code: -1, stdout, stderr: String(error) })
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      resolve({ code: code ?? -1, stdout, stderr })
    })
  })
}

test('#9 真机：降级命令逐条 shell 真跑，终产物与正常应用逐字等价', async () => {
  const cleanup = []
  try {
    const makeBasis = (config) => ({ mapped: config, candidates: join(dirname(config), 'fixture_候选.json'), kind: 'subrules' })
    // 同一形状（#8 替换草稿）两份独立 fixture：A 走正常应用，B 走降级命令
    const configA = makeConfig(cleanup, 'fixture_等价A_映射后.json', replaceConfig())
    const configB = makeConfig(cleanup, 'fixture_等价B_映射后.json', replaceConfig())
    const ops = [
      { subrule: '主机登录', field: 'user', action: 'clear' },
      { subrule: '主机登录', field: 'uid', action: 'set', standard: '用户ID' },
    ]

    // A：正常应用（真脚本两段式链）
    const draftA = createDraftService()
    for (const op of ops) draftA.edit(makeBasis(configA), op)
    const serviceA = createApplyService({ draft: draftA, runAdjust: runSkillScript })
    const resultA = await serviceA.apply(makeBasis(configA))
    assert.equal(resultA.ok, true, JSON.stringify(resultA))
    const productA = JSON.parse(readFileSync(defaultAdjustedOutputPath(configA), 'utf8'))

    // B：接缝不可用 → 降级回传命令
    const draftB = createDraftService()
    for (const op of ops) draftB.edit(makeBasis(configB), op)
    const serviceB = createApplyService({
      draft: draftB,
      runAdjust: async () => { throw new Error('[parser2plugin] 接缝不可用（测试注入）') },
    })
    const resultB = await serviceB.apply(makeBasis(configB))
    assert.equal(resultB.ok, false)
    assert.equal(resultB.code, 'executor-unavailable')
    assert.equal(resultB.commands.length, 2, JSON.stringify(resultB.commands))

    // 降级命令逐条经真实 shell 执行（复制即用的等价性证明）
    for (const command of resultB.commands) {
      const run = await runShell(command)
      assert.equal(run.code, 0, `降级命令真跑失败: ${command}\nstdout: ${run.stdout}\nstderr: ${run.stderr}`)
    }
    // 链式中间产物按横幅说明落在原产物旁（存在即链式衔接真发生了）
    assert.ok(existsSync(join(dirname(configB), '链式_1_归属调整.json')), '链式中间产物应落在原产物旁')

    // 终产物与正常应用逐字等价
    const productB = JSON.parse(readFileSync(defaultAdjustedOutputPath(configB), 'utf8'))
    assert.deepEqual(productB, productA, '降级命令跑出的终产物必须与正常应用逐字一致')
  } finally {
    for (const fn of cleanup) fn()
  }
})

// ---------- #10 真机：事件段（field-adjust 脚本族） ----------
//
// 票 #10 验收「走字段调整的脚本族，命令执行接缝支持多脚本族」的最重
// 切片：事件草稿经 apply 服务 → 真实 delete_fields.py + add_fields.py
// （先删绑定对、再重新标注，级别自动联动）→ 终产物落盘且内容逐项核对。

/** #10 事件 fixture：一条子规则带名单外事件标注（可疑登录——补判起点）。 */
function eventConfig() {
  return [
    {
      name: '告警_json_子规则',
      parser: { name: 'json', tab: '=', delimit: ' ', filter: [] },
      normalize: [
        { mappings: [], field: null, sim: null, result: [], info: null, entity: null, required: false, core: null, value: null, index: 'src_ip' },
        {
          index: '事件名称', field: 'event_name', entity: '事件', sim: true, core: false,
          mappings: [{ mappingType: 'EQUAL', mappingValue: '可疑登录', orgValue: '可疑登录' }],
          result: ['可疑登录'], value: '可疑登录', info: null, required: false,
        },
        {
          index: '事件级别', field: 'event_level', entity: '事件', sim: true, core: false,
          mappings: [{ mappingType: 'EQUAL', mappingValue: '2', orgValue: '提醒' }],
          result: ['提醒'], value: '2', info: null, required: false,
        },
      ],
      sample: '',
    },
  ]
}

test('#10 真机：事件草稿经 apply 服务 → 真 delete_fields+add_fields，终产物含新绑定对与联动级别', async () => {
  const cleanup = []
  try {
    const config = makeConfig(cleanup, 'fixture_事件_映射后.json', eventConfig())
    const basis = { mapped: config, candidates: join(dirname(config), 'fixture_候选.json'), kind: 'subrules' }

    const draft = createDraftService()
    draft.edit(basis, { subrule: '告警_json_子规则', field: '事件名称', action: 'setEvent', eventName: '终端告警', prevEventName: '可疑登录' })

    const service = createApplyService({ draft, runAdjust: runSkillScript })
    const result = await service.apply(basis)

    assert.equal(result.ok, true, JSON.stringify(result))
    // 终产物按 field-adjust 技能缺省命名（_修改后）落在原产物旁
    const finalPath = defaultModifiedOutputPath(config)
    assert.equal(result.output, finalPath)
    assert.ok(existsSync(finalPath), '正式产物未落盘')
    assert.ok(existsSync(result.export), 'Base64 导出未落盘')

    const product = JSON.parse(readFileSync(finalPath, 'utf8'))
    const entity = product[0]
    // addFields 绑定（真脚本行为，实证 2026-12-18：事件名称与事件级别是
    // 两个分离的 addFields 过滤器，各持一键——不是单过滤器绑定对）
    const filters = (entity.parser.filter || []).filter((f) => f.name === 'addFields' && f.id === '')
    const nameFilter = filters.find((f) => f.fields && f.fields['事件名称'] === '终端告警')
    assert.ok(nameFilter, '事件名称 addFields 未写入')
    const levelFilter = filters.find((f) => f.fields && f.fields['事件级别'] === '提醒')
    assert.ok(levelFilter, '事件级别 addFields 未写入（级别联动）')
    // normalize 条目：新事件名称 + 联动级别（value 写码值、result 保持显示值）
    const nameEntry = (entity.normalize || []).find((e) => e.index === '事件名称')
    assert.ok(nameEntry, '事件名称 normalize 条目缺失')
    assert.equal(nameEntry.field, 'event_name')
    assert.deepEqual(nameEntry.result, ['终端告警'])
    const levelEntry = (entity.normalize || []).find((e) => e.index === '事件级别')
    assert.ok(levelEntry, '事件级别 normalize 条目缺失')
    assert.equal(levelEntry.field, 'event_level')
    assert.deepEqual(levelEntry.result, ['提醒'])
    // removeFields 不在场是正确行为：add 步骤会撤销同字段的 removeFields
    // 标记（guide 数据操作第 2 步——避免同时声明删除与添加），终产物
    // 不留删除痕迹。
    const removeFields = (entity.parser.filter || []).find((f) => f.name === 'removeFields')
    assert.equal(removeFields, undefined, '终产物不应残留 removeFields（add 撤销了删除标记）')
    // 成功后草稿丢弃、事件前后值回传
    assert.deepEqual(draft.get(basis), { version: 0, ops: [] })
    assert.deepEqual(result.events, [
      { subrule: '告警_json_子规则', eventName: '终端告警', prevEventName: '可疑登录' },
    ])
  } finally {
    for (const fn of cleanup) fn()
  }
})

test('#10 真机：字段段+事件段同草稿一次应用 → 一份终产物同时含字段改动与事件改动', async () => {
  const cleanup = []
  try {
    const config = makeConfig(cleanup, 'fixture_混合_映射后.json', eventConfig())
    const basis = { mapped: config, candidates: join(dirname(config), 'fixture_候选.json'), kind: 'subrules' }

    const draft = createDraftService()
    draft.edit(basis, { subrule: '告警_json_子规则', field: 'src_ip', action: 'set', standard: '源地址' })
    draft.edit(basis, { subrule: '告警_json_子规则', field: '事件名称', action: 'setEvent', eventName: '终端告警', prevEventName: '可疑登录' })

    const service = createApplyService({ draft, runAdjust: runSkillScript })
    const result = await service.apply(basis)

    assert.equal(result.ok, true, JSON.stringify(result))
    const finalPath = defaultModifiedOutputPath(config)
    assert.equal(result.output, finalPath, '终产物必须锚定原产物名（_修改后），不因字段段在场而漂移')
    const product = JSON.parse(readFileSync(finalPath, 'utf8'))
    const entity = product[0]
    // 字段改动在场
    assert.equal((entity.normalize || []).find((e) => e.index === 'src_ip').field, 'src_address')
    // 事件改动在场（同前切片的核对项：分离 addFields 过滤器，实证形状）
    const filters = (entity.parser.filter || []).filter((f) => f.name === 'addFields' && f.id === '')
    assert.ok(filters.some((f) => f.fields && f.fields['事件名称'] === '终端告警'))
    assert.ok(filters.some((f) => f.fields && f.fields['事件级别'] === '提醒'))
    // 原产物不变（fixture 只被读，从未被覆盖）
    const original = JSON.parse(readFileSync(config, 'utf8'))
    assert.equal((original[0].normalize || []).find((e) => e.index === 'src_ip').field, null, '原产物必须原样')
  } finally {
    for (const fn of cleanup) fn()
  }
})

test('#10 真机：非法事件名被技能拒绝 → 行级标红指到事件行，草稿保留', async () => {
  const cleanup = []
  try {
    const config = makeConfig(cleanup, 'fixture_非法事件_映射后.json', eventConfig())
    const basis = { mapped: config, candidates: join(dirname(config), 'fixture_候选.json'), kind: 'subrules' }

    const draft = createDraftService()
    draft.edit(basis, { subrule: '告警_json_子规则', field: '事件名称', action: 'setEvent', eventName: '不存在的分类' })
    const before = draft.get(basis)

    const service = createApplyService({ draft, runAdjust: runSkillScript })
    const result = await service.apply(basis)

    assert.equal(result.ok, false)
    assert.equal(result.code, 'invalid_event_name')
    // 技能的真实 message 只列 22 名单、不点名非法值（实证 2026-12-18）——
    // 行级标红靠整批兜底（事件行身份 field=事件名称），这是契约不是缺陷。
    assert.ok(result.message.includes('终端告警'), '报错应带合法名单（供用户选）')
    assert.deepEqual(result.rows, [{ subrule: '告警_json_子规则', field: '事件名称' }], '标红行是事件行')
    assert.deepEqual(draft.get(basis), before, '被拒后草稿原样保留')
    // 整体不写：终产物不落盘
    assert.equal(existsSync(defaultModifiedOutputPath(config)), false, '被拒时终产物不得落盘')
  } finally {
    for (const fn of cleanup) fn()
  }
})

test('#10 真机：事件草稿降级命令逐条 shell 真跑，终产物与正常应用逐字等价', async () => {
  const cleanup = []
  try {
    const makeBasis = (config) => ({ mapped: config, candidates: join(dirname(config), 'fixture_候选.json'), kind: 'subrules' })
    const configA = makeConfig(cleanup, 'fixture_事件等价A_映射后.json', eventConfig())
    const configB = makeConfig(cleanup, 'fixture_事件等价B_映射后.json', eventConfig())
    const ops = [
      { subrule: '告警_json_子规则', field: '事件名称', action: 'setEvent', eventName: '终端告警', prevEventName: '可疑登录' },
    ]

    // A：正常应用（真 delete+add 链）
    const draftA = createDraftService()
    for (const op of ops) draftA.edit(makeBasis(configA), op)
    const serviceA = createApplyService({ draft: draftA, runAdjust: runSkillScript })
    const resultA = await serviceA.apply(makeBasis(configA))
    assert.equal(resultA.ok, true, JSON.stringify(resultA))
    const productA = JSON.parse(readFileSync(defaultModifiedOutputPath(configA), 'utf8'))

    // B：接缝不可用 → 降级命令
    const draftB = createDraftService()
    for (const op of ops) draftB.edit(makeBasis(configB), op)
    const serviceB = createApplyService({
      draft: draftB,
      runAdjust: async () => { throw new Error('[parser2plugin] 接缝不可用（测试注入）') },
    })
    const resultB = await serviceB.apply(makeBasis(configB))
    assert.equal(resultB.ok, false)
    assert.equal(resultB.code, 'executor-unavailable')
    assert.equal(resultB.commands.length, 2, JSON.stringify(resultB.commands))
    assert.ok(resultB.commands[0].includes('delete_fields.py'))
    assert.ok(resultB.commands[1].includes('add_fields.py'))

    // 逐条真跑（复制即用的等价性证明——事件命令含中文参数与值）
    for (const command of resultB.commands) {
      const run = await runShell(command)
      assert.equal(run.code, 0, `降级命令真跑失败: ${command}\nstdout: ${run.stdout}\nstderr: ${run.stderr}`)
    }

    const productB = JSON.parse(readFileSync(defaultModifiedOutputPath(configB), 'utf8'))
    assert.deepEqual(productB, productA, '事件降级命令跑出的终产物必须与正常应用逐字一致')
  } finally {
    for (const fn of cleanup) fn()
  }
})

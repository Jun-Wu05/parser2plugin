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

import { bundledSkillPath, runSkillScript } from '../lib/executor.js'
import { defaultAdjustedOutputPath, createApplyService } from '../lib/apply.js'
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

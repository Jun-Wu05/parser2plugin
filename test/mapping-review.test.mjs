/**
 * #5 标准字段映射表（只读）的 seam 测试。
 *
 * 端到端通路（与票 #5 评论里的定案一致）：
 *   agent 调 parser_mapping_review { mapped, candidates, kind }
 *   → host 半直接读两份产物 JSON（零脚本执行、零判定）
 *   → 组装表模型 → render 摘要行 + presentationMeta 全表
 *   → client 半摘要卡片 + 宽面板（本地搜索/筛选/分页）。
 *
 * 本文件从最小的一块开始：标准字段目录资产（技能自带的 标准字段.txt，TSV）
 * 的展示级反查——映射后产物里归属映射四件的 field 是英文别名，面板要显示
 * 中文系统属性名称。规格明文「标准字段目录读取技能自带的领域资产，不复制
 * 一份」；这里只取展示所需两列，不复制任何判定索引（那是技能的事）。
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile, mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  parseStandardFields,
  buildDisplayNameMap,
  loadDisplayNameMap,
} from '../lib/standard-names.js'
import { mergeValueSamples, reviewFromPaths } from '../lib/mapping-review.js'
import { loadEventCatalog } from '../lib/event-catalog.js'

import * as host from '../lib/index.js'
import { fixtureArgs } from './fixtures/mapping/args.mjs'

/** 假宿主：与 test/plugin.test.mjs 同款，把工具注册收下来。 */
function registerTool() {
  const registered = []
  host.apply({
    tools: { register: (definition) => { registered.push(definition) } },
    skills: { registerProvider: () => () => {} },
  })
  return registered[0]
}

test('execute 读两份产物组装表模型：行身份=原始字段名，排除索引不进表', async () => {
  const tool = registerTool()
  const value = await tool.execute(fixtureArgs())
  assert.equal(value.status, 'ok')
  assert.equal(value.title, '标准字段映射表')
  assert.equal(value.kind, 'subrules')

  // 子规则清单（宽面板的切换页签）：名 + 行数（事件名称/事件级别不进表）
  assert.deepEqual(value.subrules, [
    { name: '主机登录_kv_子规则', fieldCount: 5 },
    { name: '告警_json_子规则', fieldCount: 5 },
  ])

  // 归属映射的展示名走目录资产反查（英文别名 → 中文名）
  const srcRow = value.rows.find((row) => row.subrule === '主机登录_kv_子规则' && row.field === 'src_ip')
  assert.equal(srcRow.standard, '源地址')
  assert.equal(srcRow.status, 'mapped')

  // 目录外别名原样显示，不猜不编
  const aliasRow = value.rows.find((row) => row.field === 'old_field')
  assert.equal(aliasRow.standard, 'some_field')

  // 未匹配行：standard 为空串，状态两态
  const unmatched = value.rows.find((row) => row.field === 'user_agent')
  assert.equal(unmatched.standard, '')
  assert.equal(unmatched.status, 'unmatched')

  // 排除索引（审计锚点/链路持有）不进表
  assert.equal(
    value.rows.some((row) => row.field === 'original_log' || row.field === '日志类型'),
    false,
  )
  // 事件名称/事件级别是链路持有字段，同样不进表（fixture 第二条子规则已带标注条目）
  assert.equal(value.rows.some((row) => row.field === '事件名称' || row.field === '事件级别'), false)
  assert.deepEqual(value.summary, { total: 10, matched: 8, unmatched: 2, eventsPending: 2 })
})

test('摘要行：前 5 行映射 + 未匹配数，第 6 行不进摘要', async () => {
  const tool = registerTool()
  const args = fixtureArgs()
  const value = await tool.execute(args)
  const text = tool.output.render(args, value)[0].text

  // fixture 有 7 条已映射行，按产物顺序前 5 条进摘要（行身份→中文展示名）
  assert.match(text, /src_ip→源地址/)
  assert.match(text, /dst_ip→目的地址/)
  assert.match(text, /user→用户ID/)
  assert.match(text, /threat_type→威胁类型/)
  assert.match(text, /未匹配 2/)
  // 第 6 条（old_field，目录外别名原样显示）与第 7 条（http_method）不进摘要
  assert.doesNotMatch(text, /old_field/)
  assert.doesNotMatch(text, /http_method/)
})

test('匹配依据五档派生：对照候选单得出判定出处，纯展示不做规则裁决', async () => {
  const tool = registerTool()
  const value = await tool.execute(fixtureArgs())
  const evidenceOf = (field) => {
    const row = value.rows.find((item) => item.field === field)
    assert.ok(row, `fixture 里应有字段 ${field}`)
    return row.evidence
  }

  // 枚举短路 → 固定规则自动匹配（跳过了模型判定）
  assert.equal(evidenceOf('http_method'), 'auto_rule')
  // 判给候选第 1 名且 score=1.0 → 与最佳候选一致
  assert.equal(evidenceOf('src_ip'), 'top_candidate')
  assert.equal(evidenceOf('dst_ip'), 'top_candidate')
  // 判给候选第 2 名 → 模型选定候选第 N 名（最值得人工核对的一档）
  assert.equal(evidenceOf('user'), 'candidate:2')
  // 不在候选单（候选单只收待映射字段）→ 沿用原有映射
  assert.equal(evidenceOf('old_field'), 'existing')
  // 未匹配 → 无依据
  assert.equal(evidenceOf('user_agent'), '')
  assert.equal(evidenceOf('alert_name'), '')
})

test('样例列：候选单值画像合并——跨来源去重求和、来源取最高优先级、按计数降序', async () => {
  const tool = registerTool()
  const value = await tool.execute(fixtureArgs())
  const samplesOf = (field) => {
    const row = value.rows.find((item) => item.field === field)
    assert.ok(row, `fixture 里应有字段 ${field}`)
    return row.samples
  }

  // src_ip 在两个画像里出现：excel{1.2.3.4:3, 10.0.0.1:2} + sample{1.2.3.4:1}
  // → 1.2.3.4 合并为 4 次、来源标全量日志扫描（excel）
  assert.deepEqual(samplesOf('src_ip'), [
    { value: '1.2.3.4', count: 4, source: 'excel' },
    { value: '10.0.0.1', count: 2, source: 'excel' },
  ])
  assert.deepEqual(samplesOf('user'), [
    { value: 'S-1-5-21-100', count: 5, source: 'excel' },
    { value: 'S-1-5-21-200', count: 1, source: 'excel' },
  ])
  // 不在候选单的字段没有样例（沿用原有映射：old_field 无值画像）
  assert.deepEqual(samplesOf('old_field'), [])
})

test('样例合并封顶 20 条：按计数降序、值字典序取前 20', () => {
  const values = {}
  for (let i = 1; i <= 25; i++) values[`v${String(i).padStart(2, '0')}`] = 26 - i // v01=25 … v25=1
  const merged = mergeValueSamples([{ owner: 'r', source: 'excel', values }])
  assert.equal(merged.length, 20)
  assert.deepEqual(merged[0], { value: 'v01', count: 25, source: 'excel' })
  assert.deepEqual(merged[19], { value: 'v20', count: 6, source: 'excel' })
  assert.equal(merged.some((item) => item.value === 'v21'), false)
})

test('config kind：normalize 嵌在任意深度的 dict 里也要读到（与技能递归写回对称）', async () => {
  const tool = registerTool()
  const value = await tool.execute({
    mapped: fileURLToPath(new URL('fixtures/mapping/mapped-config.json', import.meta.url)),
    candidates: fileURLToPath(new URL('fixtures/mapping/candidates.json', import.meta.url)),
    kind: 'config',
  })

  assert.equal(value.kind, 'config')
  // 嵌套一层 children 的子规则被找出来做页签；original_log 仍不进表
  assert.deepEqual(value.subrules, [{ name: '防火墙_kv_子规则', fieldCount: 2 }])
  const srcRow = value.rows.find((row) => row.field === 'src_ip')
  assert.equal(srcRow.standard, '源地址')
  assert.equal(srcRow.status, 'mapped')
  assert.equal(srcRow.evidence, 'top_candidate')
  assert.equal(value.rows.some((row) => row.field === 'original_log'), false)
  assert.deepEqual(value.summary, { total: 2, matched: 1, unmatched: 1, eventsPending: 1 })
})

test('目录资产解析：容忍 BOM，按 TSV 取出系统属性名称与字段名称', () => {
  const raw = '\uFEFF系统属性名称\t属性分类\t字段名称\t属性类型\t描述\t枚举值\t对象\n'
    + '源地址\t业务属性\tsrc_address\tIP\t\t\t流量,登录\n'
    + '目的地址\t业务属性\tdst_address\tIP\t\t\t流量,登录\n'
  assert.deepEqual(parseStandardFields(raw), [
    { system: '源地址', fieldName: 'src_address' },
    { system: '目的地址', fieldName: 'dst_address' },
  ])
})

test('目录资产解析：表头不符大声失败（技能资产被改动不能静默错位取列）', () => {
  const raw = '系统属性名称\t字段名称\n源地址\tsrc_address\n'
  assert.throws(() => parseStandardFields(raw), /表头不符/)
})

test('展示索引：空字段名跳过，小写 first-wins，键为小写英文别名', () => {
  const raw = '系统属性名称\t属性分类\t字段名称\t属性类型\t描述\t枚举值\t对象\n'
    + '源地址\t业务属性\tsrc_address\tIP\t\t\t流量,登录\n'
    + '占位\t业务属性\t\t字符\t\t\t\n'
  const map = buildDisplayNameMap(parseStandardFields(raw))
  assert.equal(map.size, 1)
  assert.equal(map.get('src_address'), '源地址')
})

test('展示索引读真实随包资产：锚点值与资产内容一致', async () => {
  const map = await loadDisplayNameMap()
  // 锚点值 2026-12-16 从资产逐行核实（标准字段.txt 第 58/371/373 行）
  assert.equal(map.get('src_address'), '源地址')
  assert.equal(map.get('dst_address'), '目的地址')
  assert.equal(map.get('http_method'), 'HTTP请求方法')
  assert.ok(map.size > 300, `真实资产应有数百行，实际 ${map.size}`)
})

test('排除索引与技能常量一致：两侧源码各取成员逐字比对（技能演进先红）', async () => {
  const python = await readFile(
    new URL('../skills/parser-skills/_shared/standard_catalog.py', import.meta.url),
    'utf8',
  )
  const skillMembers = [...python.matchAll(/MAPPING_EXCLUDED_INDICES\s*=\s*frozenset\(\s*\{([^}]*)\}/g)]
    .flatMap((match) => [...match[1].matchAll(/"([^"]+)"/g)].map((item) => item[1]))
    .sort()
  const plugin = await readFile(new URL('../lib/mapping-review.js', import.meta.url), 'utf8')
  const pluginMembers = [...plugin.matchAll(/EXCLUDED_INDICES\s*=\s*new Set\(\[([^\]]*)\]/g)]
    .flatMap((match) => [...match[1].matchAll(/'([^']+)'/g)].map((item) => item[1]))
    .sort()
  assert.ok(skillMembers.length > 0, '技能侧应提取到 MAPPING_EXCLUDED_INDICES 成员（提取失败说明源码形状变了）')
  assert.deepEqual(pluginMembers, skillMembers, '插件排除索引必须与技能 MAPPING_EXCLUDED_INDICES 逐字一致')
})

// ------------------------------------------------------------ #6 模型扩展

test('#6 basis：execute 把产物基准嵌进表模型（草稿服务的键控依据）', async () => {
  const tool = registerTool()
  const args = fixtureArgs()
  const value = await tool.execute(args)
  assert.deepEqual(value.basis, {
    mapped: args.mapped,
    candidates: args.candidates,
    kind: 'subrules',
  })
})

test('#6 standards：标准字段目录两列进模型，黑名单四字段被滤掉', async () => {
  const tool = registerTool()
  const value = await tool.execute(fixtureArgs())
  assert.ok(Array.isArray(value.standards))
  assert.ok(value.standards.length > 300, `真实目录应有数百行，实际 ${value.standards.length}`)
  // 锚点（真实资产逐行核实）
  const src = value.standards.find((item) => item.system === '源地址')
  assert.equal(src.fieldName, 'src_address')
  const httpMethod = value.standards.find((item) => item.system === 'HTTP请求方法')
  assert.equal(httpMethod.fieldName, 'http_method')
  // 黑名单四字段（专属链路持有，mapping_adjust 以 invalid_input 拒绝）
  const names = value.standards.map((item) => item.system)
  for (const black of ['事件名称', '事件级别', '日志类型', '威胁类型']) {
    assert.equal(names.includes(black), false, `${black} 不应出现在下拉数据源里`)
  }
})

test('#6 黑名单与技能常量一致：源码正则提取逐字比对（技能演进先红）', async () => {
  const python = await readFile(
    new URL('../skills/parser-skills/_shared/standard_catalog.py', import.meta.url),
    'utf8',
  )
  const skillMembers = [...python.matchAll(/MAPPING_EXCLUDED_STANDARD_FIELDS\s*=\s*frozenset\(\s*\{([^}]*)\}/g)]
    .flatMap((match) => [...match[1].matchAll(/"([^"]+)"/g)].map((item) => item[1]))
    .sort()
  const plugin = await readFile(new URL('../lib/mapping-review.js', import.meta.url), 'utf8')
  const pluginMembers = [...plugin.matchAll(/STANDARD_BLACKLIST\s*=\s*new Set\(\[([^\]]*)\]/g)]
    .flatMap((match) => [...match[1].matchAll(/'([^']+)'/g)].map((item) => item[1]))
    .sort()
  assert.ok(skillMembers.length > 0, '技能侧应提取到 MAPPING_EXCLUDED_STANDARD_FIELDS 成员（提取失败说明源码形状变了）')
  assert.deepEqual(pluginMembers, skillMembers, '插件下拉黑名单必须与技能 MAPPING_EXCLUDED_STANDARD_FIELDS 逐字一致')
})

test('#6 hasValueMapping：带值映射的行标出来（改判禁用的依据，纯事实搬运）', async () => {
  const tool = registerTool()
  const value = await tool.execute(fixtureArgs())
  const rowOf = (field, subrule) => {
    const row = value.rows.find((item) => item.field === field && (subrule === undefined || item.subrule === subrule))
    assert.ok(row, `fixture 里应有字段 ${field}`)
    return row
  }
  // result_code 带值映射（枚举填充后收口的形态：归属与值映射并存）
  assert.equal(rowOf('result_code').hasValueMapping, true)
  // threat_type 条目带 value 无 mappings → 不是值映射行
  assert.equal(rowOf('threat_type').hasValueMapping, false)
  // 普通已映射行无 mappings
  assert.equal(rowOf('src_ip').hasValueMapping, false)
  // 未匹配行也如实标 false（值映射与归属是两回事）
  assert.equal(rowOf('alert_name').hasValueMapping, false)
})

test('#6 带值映射判定与技能守卫源码一致：mappings 非空即拒 set（技能演进先红）', async () => {
  // 技能侧事实：mapping_adjust.py 以 entry.get("mappings") 非空判「已带值映射」
  // 拒绝 set。插件 buildRawRows 的 hasValueMapping 用同一谓词（Array.isArray
  // (entry.mappings) && length > 0）。两侧源码正则提取钉死，技能侧演进先红。
  const python = await readFile(
    new URL('../skills/parser-skills/field-mapping/scripts/mapping_adjust.py', import.meta.url),
    'utf8',
  )
  const skillPredicate = [...python.matchAll(/with_mappings = \[[\s\S]*?entry\.get\("mappings"\)[\s\S]*?\]/g)]
  assert.ok(skillPredicate.length > 0, '技能侧应提取到 mappings 非空判定（提取失败说明源码形状变了）')
  const plugin = await readFile(new URL('../lib/mapping-review.js', import.meta.url), 'utf8')
  assert.match(plugin, /hasValueMapping: Array\.isArray\(entry\.mappings\) && entry\.mappings\.length > 0/,
    '插件 hasValueMapping 谓词必须与技能 mapping_adjust 的值映射在身判定同源')
})

test('#6 reserved：灰区四字段跟随子规则给值，固定顺序 事件名称/事件级别/日志类型/威胁类型', async () => {
  const tool = registerTool()
  const value = await tool.execute(fixtureArgs())
  assert.ok(Array.isArray(value.reserved))

  // 主机登录子规则：日志类型有值（主机登录）、威胁类型有值（暴力破解）、
  // 事件名称/事件级别不在 normalize 里（fixture 里只有 addFields 尾巴）→ 未标注
  const kv = value.reserved.find((item) => item.subrule === '主机登录_kv_子规则')
  assert.ok(kv)
  assert.deepEqual(kv.fields.map((item) => item.name), ['事件名称', '事件级别', '日志类型', '威胁类型'])
  const kvByName = Object.fromEntries(kv.fields.map((item) => [item.name, item]))
  assert.equal(kvByName['日志类型'].value, '主机登录')
  assert.equal(kvByName['威胁类型'].value, '暴力破解')
  assert.equal(kvByName['事件名称'].value, '')
  assert.equal(kvByName['事件级别'].value, '')

  // 告警子规则：事件名称/事件级别条目在 normalize 里（value / result[0] 两形态）
  const json = value.reserved.find((item) => item.subrule === '告警_json_子规则')
  assert.ok(json)
  const jsonByName = Object.fromEntries(json.fields.map((item) => [item.name, item]))
  assert.equal(jsonByName['事件名称'].value, '可疑登录')
  assert.equal(jsonByName['事件级别'].value, '提醒')
  // 日志类型条目缺失 → 未标注（json 白板子规则没有日志类型 normalize 条目）
  assert.equal(jsonByName['日志类型'].value, '')
  assert.equal(jsonByName['威胁类型'].value, '')
})

// ------------------------------------------------------------ #10 事件标注

test('#10 events：每条子规则的事件标注事实进模型（名称/级别/待确认三态）', async () => {
  const tool = registerTool()
  const value = await tool.execute(fixtureArgs())
  assert.ok(Array.isArray(value.events))
  assert.equal(value.events.length, 2, 'fixture 有 2 条子规则，各一行')

  const byName = Object.fromEntries(value.events.map((item) => [item.subrule, item]))

  // 告警子规则：normalize 条目里有事件名称（可疑登录）——不在 22 名单内，
  // 值与判定状态分开陈述：pendingReason='invalid'（原值如实展示）
  const json = byName['告警_json_子规则']
  assert.equal(json.eventName, '可疑登录')
  assert.equal(json.eventLevel, '提醒')
  assert.equal(json.pending, true)
  assert.equal(json.pendingReason, 'invalid')
  assert.equal(json.prevEventName, '可疑登录')

  // 主机登录子规则：addFields 绑定对（事件名称=暴力破解）——同样不在
  // 22 名单内（fixture 故意的：真实世界收口后确实会出现名单外残留），
  // 读值优先 addFields 绑定（技能 read_entity_event_name 同款优先级）
  const kv = byName['主机登录_kv_子规则']
  assert.equal(kv.eventName, '暴力破解')
  assert.equal(kv.eventLevel, '提醒')
  assert.equal(kv.pending, true)
  assert.equal(kv.pendingReason, 'invalid')
})

test('#10 events：22 名单内的合法标注 → pending=false（有效标注态）', async () => {
  // 用锚点值把告警子规则的 normalize 事件名称换成名单内值（终端告警）
  const anchor = await loadEventCatalog()
  assert.equal(anchor.levelOf('终端告警'), '提醒')
  const doc = JSON.parse(await readFile(new URL('./fixtures/mapping/mapped-subrules.json', import.meta.url), 'utf8'))
  const entry = doc[1].normalize.find((item) => item.index === '事件名称')
  entry.result = ['终端告警']
  entry.value = '终端告警'
  entry.mappings = [{ mappingType: 'EQUAL', mappingValue: '终端告警', orgValue: '终端告警' }]
  const dir = await mkdtemp(join(tmpdir(), 'p2p-events-'))
  const path = join(dir, 'mapped-subrules.json')
  await writeFile(path, JSON.stringify(doc), 'utf8')
  try {
    const value = await reviewFromPaths({ mapped: path, candidates: fixtureArgs().candidates, kind: 'subrules' })
    const json = value.events.find((item) => item.subrule === '告警_json_子规则')
    assert.equal(json.eventName, '终端告警')
    assert.equal(json.eventLevel, '提醒')
    assert.equal(json.pending, false)
    assert.equal(json.pendingReason, '')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('#10 events：缺事件名称 → pendingReason=missing（判定失败、宁缺勿错）', async () => {
  const doc = JSON.parse(await readFile(new URL('./fixtures/mapping/mapped-subrules.json', import.meta.url), 'utf8'))
  doc[1].normalize = doc[1].normalize.filter((item) => item.index !== '事件名称' && item.index !== '事件级别')
  const dir = await mkdtemp(join(tmpdir(), 'p2p-events-'))
  const path = join(dir, 'mapped-subrules.json')
  await writeFile(path, JSON.stringify(doc), 'utf8')
  try {
    const value = await reviewFromPaths({ mapped: path, candidates: fixtureArgs().candidates, kind: 'subrules' })
    const json = value.events.find((item) => item.subrule === '告警_json_子规则')
    assert.equal(json.eventName, '')
    assert.equal(json.eventLevel, '')
    assert.equal(json.pending, true)
    assert.equal(json.pendingReason, 'missing')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('#10 eventCatalog：22 分类名单与级别联动数据进模型（插件不复制绑定表）', async () => {
  const tool = registerTool()
  const value = await tool.execute(fixtureArgs())
  assert.ok(Array.isArray(value.eventCatalog.threat))
  assert.ok(Array.isArray(value.eventCatalog.nonThreat))
  assert.equal(value.eventCatalog.threat.length, 6)
  assert.equal(value.eventCatalog.nonThreat.length, 16)
  // 级别常量随 catalog 数据过 wire（client 半从数据派生 levelOf，不过函数）
  assert.equal(value.eventCatalog.threatLevel, '提醒')
  assert.equal(value.eventCatalog.nonThreatLevel, '信息')
  // 事件行状态对照目录：合法名 → 已标注
  assert.equal(value.events.find((item) => item.subrule === '告警_json_子规则').pending, true)
  assert.equal(value.events.find((item) => item.subrule === '告警_json_子规则').pendingReason, 'invalid')
})

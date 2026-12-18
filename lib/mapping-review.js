/**
 * 标准字段映射表的表模型组装（host 半，#5 只读版）。
 *
 * 数据契约（票 #5 定案）：表模型只从技能的两份结构化产物组装——
 * - 映射后产物（mapping_finalize.py 的 JSON 产物）：行与当前归属的来源；
 * - 候选产物（mapping_candidates.py 的候选单）：样例与匹配依据的来源。
 * 本模块不执行任何脚本、不做任何判定（ADR-0001）：占用裁决、黑名单、歧义
 * 拦截全在技能里；这里只把既有文件里的事实搬到人面前。
 *
 * 行身份用原始字段名（规格：避开「标准字段名命中多个原始字段」的歧义）；
 * 跨子规则的行由（子规则, 原始字段名）共同定位。排除索引（审计锚点与链路
 * 持有字段）不进表——成员与技能 MAPPING_EXCLUDED_INDICES 逐字一致，一致性
 * 由 test/mapping-review.test.mjs 从两侧源码正则提取钉死，技能侧演进会先红。
 */

import { readFile } from 'node:fs/promises'

import { loadDisplayNameMap, parseStandardFields, STANDARD_FIELDS_ASSET } from './standard-names.js'
import { loadEventCatalog } from './event-catalog.js'

/** 产物形态：白板路径收口后的子规则数组，或配置路径收口后的配置数组。 */
export const KINDS = ['subrules', 'config']

/** 排除索引：审计锚点与链路持有字段，改判与清除均被技能拒绝，也不进表。 */
const EXCLUDED_INDICES = new Set(['original_log', '日志类型', '事件名称', '事件级别'])

/**
 * 映射目标黑名单（#6 下拉过滤依据）：这些标准字段只能由各自的专属链路写入，
 * mapping_adjust.py 的 set 以 invalid_input 拒绝（技能 _BLACKLIST_HINTS 指引
 * 对应链路）。与技能 MAPPING_EXCLUDED_STANDARD_FIELDS 逐字一致——一致性由
 * test/mapping-review.test.mjs 从两侧源码正则提取钉死。
 * 注意方向：EXCLUDED_INDICES 挡输入侧行，本表挡下拉里的目标。
 */
const STANDARD_BLACKLIST = new Set(['事件名称', '事件级别', '日志类型', '威胁类型'])

/**
 * 灰区字段（用户裁决 2026-12-17）：面板置顶灰区固定顺序列这四个
 * 专属链路持有的标准字段；值按子规则从映射后产物读，未出现为空串。
 * 原始日志（审计锚点）不进灰区。
 */
const RESERVED_FIELD_ORDER = ['事件名称', '事件级别', '日志类型', '威胁类型']

/**
 * 从映射后产物取「带 normalize 的实体」清单。
 * - subrules：扁平实体数组，normalize 在顶层；
 * - config：normalize 可能嵌在任意深度的 dict 里（与技能 apply_decisions_to_config
 *   的递归写回对称：写得到的地方就读得到）。
 * @param {unknown} mappedDoc - 映射后产物（JSON 数组）。
 * @param {string} kind - 'subrules' | 'config'。
 * @returns {{name: string, normalize: unknown[]}[]}
 */
export function collectRuleEntities(mappedDoc, kind) {
  const entities = []
  if (kind === 'subrules') {
    for (const entity of Array.isArray(mappedDoc) ? mappedDoc : []) {
      if (entity === null || typeof entity !== 'object') continue
      if (!Array.isArray(entity.normalize)) continue
      entities.push({ name: typeof entity.name === 'string' ? entity.name : '', normalize: entity.normalize })
    }
    return entities
  }
  const walk = (node) => {
    if (Array.isArray(node)) {
      for (const item of node) walk(item)
      return
    }
    if (node === null || typeof node !== 'object') return
    if (Array.isArray(node.normalize)) {
      entities.push({ name: typeof node.name === 'string' ? node.name : '', normalize: node.normalize })
    }
    for (const value of Object.values(node)) walk(value)
  }
  walk(mappedDoc)
  return entities
}

/**
 * 实体清单 → 行（未做展示名换算与依据派生的原始行）。
 * 同一子规则内同名条目 first-wins（对齐技能 mappable_indexes 的保序去重语义）。
 * hasValueMapping（#6）：命中条目带非空 mappings = 已带值映射——技能 set 拒绝
 * 的依据（旧值映射属旧标准字段的枚举，改判必错配）；纯事实搬运，不做裁决。
 * @returns {{subrule: string, field: string, alias: string, status: 'mapped'|'unmatched', hasValueMapping: boolean}[]}
 */
export function buildRawRows(entities) {
  const rows = []
  for (const entity of entities) {
    const seen = new Set()
    for (const entry of entity.normalize) {
      if (entry === null || typeof entry !== 'object') continue
      const index = typeof entry.index === 'string' ? entry.index : ''
      if (index === '' || EXCLUDED_INDICES.has(index)) continue
      if (seen.has(index)) continue
      seen.add(index)
      const alias = typeof entry.field === 'string' && entry.field !== '' ? entry.field : ''
      rows.push({
        subrule: entity.name,
        field: index,
        alias,
        status: alias === '' ? 'unmatched' : 'mapped',
        hasValueMapping: Array.isArray(entry.mappings) && entry.mappings.length > 0,
      })
    }
  }
  return rows
}

/**
 * #10 事件标注事实（纯读取，零判定——「值是否合法」的唯一裁决在技能
 * event_binding.read_entity_event_name 的查表，这里只把读到的值与其对照
 * 技能目录的呈现状态分开陈述）。
 * 读值优先级与技能 read_entity_event_name 一致：addFields 固定值绑定
 * 优先（含白板 fixture 形态的 parser_filter_tail 兼容），normalize 条目
 * 兜底（显示值优先 result[0]，无 result 兜底 value——事件级别条目 value
 * 写码值、result 保持显示值）。
 * @param {object} entity - 一条子规则（原始 JSON 对象，事件字段可能不在
 *   collectRuleEntities 提取的形状里——fixture 的 parser_filter_tail 在
 *   parser 之外，读取直接吃原始对象）。
 * @returns {{eventName: string, eventLevel: string}}
 */
export function readEntityEvent(entity) {
  const readFromFilter = (field) => {
    const filters = [
      ...((entity.parser && Array.isArray(entity.parser.filter)) ? entity.parser.filter : []),
      ...(Array.isArray(entity.parser_filter_tail) ? entity.parser_filter_tail : []),
    ]
    for (const filter of filters) {
      if (filter === null || typeof filter !== 'object') continue
      if (filter.name !== 'addFields' || filter.id !== '') continue
      const fields = filter.fields
      if (fields !== null && typeof fields === 'object' && typeof fields[field] === 'string') {
        return fields[field]
      }
    }
    return ''
  }
  const readFromNormalize = (byIndex, byFieldKey) => {
    for (const entry of entity.normalize ?? []) {
      if (entry === null || typeof entry !== 'object') continue
      const index = typeof entry.index === 'string' ? entry.index : ''
      const fieldKey = typeof entry.field === 'string' ? entry.field : ''
      if (index === '' && fieldKey === '') continue
      const result = Array.isArray(entry.result) && entry.result.length > 0 && typeof entry.result[0] === 'string'
        ? entry.result[0]
        : ''
      const value = result !== '' ? result : (typeof entry.value === 'string' ? entry.value : '')
      if (index === byIndex) return value
      if (fieldKey === byFieldKey && index === '') return value
    }
    return ''
  }
  const eventName = readFromFilter('事件名称') || readFromNormalize('事件名称', 'event_name')
  const eventLevel = readFromFilter('事件级别') || readFromNormalize('事件级别', 'event_level')
  return { eventName, eventLevel }
}

/**
 * 灰区数据（#6）：每条子规则的四个专属链路持有字段值，从映射后产物读。
 * 参照技能 mapping_finalize._extract_chain_value（它是超集）：按 index 或
 * field（event_name/event_level/log_type/threat_type）匹配条目，显示值
 * 优先 result[0]（事件级别条目 value 写码值、result 保持显示值——
 * event_binding 的写入契约），无 result 时兜底 value。读不到为空串
 * （「未标注」由 client 翻译）——只搬事实，不判定标注是否合法。
 * @param {object} entity - 一条子规则（白板形态）
 * @returns {{name: string, value: string}[]}
 */
export function collectReservedFields(entity) {
  const byIndex = new Map()
  const byField = new Map()
  for (const entry of entity.normalize ?? []) {
    if (entry === null || typeof entry !== 'object') continue
    const index = typeof entry.index === 'string' ? entry.index : ''
    const field = typeof entry.field === 'string' ? entry.field : ''
    if (index === '' && field === '') continue
    const result = Array.isArray(entry.result) && entry.result.length > 0 && typeof entry.result[0] === 'string'
      ? entry.result[0]
      : ''
    // 显示值优先 result[0]（事件级别条目 value 写码值、result 保持显示值——
    // event_binding 的写入契约）；无 result 时兜底 value。
    const value = result !== '' ? result : (typeof entry.value === 'string' ? entry.value : '')
    if (index !== '') byIndex.set(index, value)
    if (field !== '') byField.set(field, value)
  }
  return RESERVED_FIELD_ORDER.map((name) => ({
    name,
    value: byIndex.get(name)
      ?? byField.get(
        name === '事件名称' ? 'event_name'
          : name === '事件级别' ? 'event_level'
            : name === '日志类型' ? 'log_type'
              : 'threat_type',
      )
      ?? '',
  }))
}

/**
 * 候选单值画像的来源优先级：全量日志扫描 > 白板样本 > 配置预览。
 * 这是展示层的呈现选择（同名值跨来源合并时标信息量最大的来源），不是规则
 * 判定——不影响任何写回与裁决。
 */
const SOURCE_PRIORITY = { excel: 3, sample: 2, config_preview: 1 }

/** 每行样例上限（票 #5 定案：以计数替代行号，点开最多 20 个去重值）。 */
export const MAX_SAMPLES = 20

/**
 * 候选单的值画像 → 展示样例：跨画像按值去重、计数求和、来源取最高优先级，
 * 按（计数降序、值字典序）取前 20——排序键与技能 _profile_payload 一致。
 * @param {unknown[]} profiles - candidates.fields[].value_profiles。
 * @returns {{value: string, count: number, source: string}[]}
 */
export function mergeValueSamples(profiles) {
  const merged = new Map()
  for (const profile of Array.isArray(profiles) ? profiles : []) {
    if (profile === null || typeof profile !== 'object') continue
    const source = typeof profile.source === 'string' ? profile.source : ''
    const priority = SOURCE_PRIORITY[source] ?? 0
    const values = profile.values !== null && typeof profile.values === 'object' && !Array.isArray(profile.values)
      ? profile.values
      : {}
    for (const [value, rawCount] of Object.entries(values)) {
      const count = typeof rawCount === 'number' && Number.isFinite(rawCount) ? rawCount : 0
      const current = merged.get(value)
      if (current === undefined) {
        merged.set(value, { value, count, priority, source })
      } else {
        current.count += count
        if (priority > current.priority) {
          current.priority = priority
          current.source = source
        }
      }
    }
  }
  return [...merged.values()]
    .sort((a, b) => b.count - a.count || (a.value < b.value ? -1 : a.value > b.value ? 1 : 0))
    .slice(0, MAX_SAMPLES)
    .map(({ value, count, source }) => ({ value, count, source }))
}

/**
 * 候选单 → 按字段索引的判定出处资料（只取展示所需）。
 * @returns {Map<string, {enumShort: boolean, names: string[], firstScore: number}>}
 */
export function buildCandidateIndex(candidatesDoc) {
  const index = new Map()
  for (const entry of candidatesDoc.fields) {
    if (entry === null || typeof entry !== 'object' || typeof entry.field !== 'string') continue
    const candidates = Array.isArray(entry.candidates) ? entry.candidates : []
    index.set(entry.field, {
      enumShort: entry.enum_short_circuit !== null && entry.enum_short_circuit !== undefined,
      names: candidates.map((item) => (item !== null && typeof item === 'object' && typeof item.name === 'string' ? item.name : '')),
      firstScore: candidates[0] !== null && typeof candidates[0] === 'object' && typeof candidates[0].score === 'number' ? candidates[0].score : 0,
      profiles: Array.isArray(entry.value_profiles) ? entry.value_profiles : [],
    })
  }
  return index
}

/**
 * 已映射行的判定出处（票 #5 与用户定案的五档；码值由 client 半翻译成白话）：
 * - 'auto_rule'    枚举短路：脚本固定规则确定性命中，跳过了模型判定
 * - 'top_candidate' 判给候选第 1 名且精确层命中（score=1.0）
 * - 'candidate:N'  判给候选第 N 名——模型没选打分最高的，最值得人工核对
 * - 'existing'     不在候选单（候选单只收待映射字段）＝收口前已映射，本轮未动
 * - ''             说不清出处（含未匹配行）
 * 只对照既有文件里的描述性信息，不碰占用/黑名单等规则裁决。
 * @param {string} field - 原始字段名。
 * @param {string} standard - 当前行展示的标准字段中文名。
 * @param {Map} candidateIndex - buildCandidateIndex 的产物。
 * @returns {string}
 */
export function deriveEvidence(field, standard, candidateIndex) {
  const entry = candidateIndex.get(field)
  if (entry === undefined) return 'existing'
  if (entry.enumShort) return 'auto_rule'
  const rank = entry.names.indexOf(standard)
  if (rank === -1) return ''
  if (rank === 0 && entry.firstScore === 1) return 'top_candidate'
  return `candidate:${rank + 1}`
}

/** 读 JSON 文件；读不到/解析失败给一句带路径的可读错误。 */
async function readJson(path, what) {
  let raw
  try {
    raw = await readFile(path, 'utf8')
  } catch (error) {
    throw new Error(`[parser_mapping_review] 读不到${what}: ${path}（${error.code ?? error.message}）`)
  }
  try {
    return JSON.parse(raw)
  } catch {
    throw new Error(`[parser_mapping_review] ${what}不是合法 JSON: ${path}`)
  }
}

/**
 * 标准字段目录两列（#6 下拉数据源）：滤掉黑名单四字段（专属链路持有，
 * 技能 set 拒绝）；用户裁决的呈现过滤，不是规则判定——技能的应用期拒绝
 * 仍是唯一裁决。
 * @returns {{system: string, fieldName: string}[]}
 */
export async function loadStandardOptions(asset = STANDARD_FIELDS_ASSET) {
  const rows = parseStandardFields(await readFile(asset, 'utf8'))
  return rows
    .filter((row) => !STANDARD_BLACKLIST.has(row.system))
    .map(({ system, fieldName }) => ({ system, fieldName }))
}

/**
 * 组装只读表模型（#5 定案的端到端入口；#6 追加 basis/standards/
 * hasValueMapping/reserved 四块，向后兼容）。
 * @param {{mapped: string, candidates: string, kind: string}} args - 两份产物路径 + 形态。
 * @returns {Promise<object>} 与 lib/index.js OUTPUT_SCHEMA 一致的表模型。
 */
export async function reviewFromPaths({ mapped, candidates, kind }) {
  if (typeof mapped !== 'string' || mapped === '') {
    throw new Error('[parser_mapping_review] 缺少 mapped（映射后产物 JSON 路径）')
  }
  if (typeof candidates !== 'string' || candidates === '') {
    throw new Error('[parser_mapping_review] 缺少 candidates（候选产物 JSON 路径）')
  }
  if (!KINDS.includes(kind)) {
    throw new Error(`[parser_mapping_review] kind 必须是 ${KINDS.join(' / ')} 之一，收到: ${JSON.stringify(kind)}`)
  }

  const mappedDoc = await readJson(mapped, '映射后产物')
  if (!Array.isArray(mappedDoc)) {
    throw new Error(`[parser_mapping_review] 映射后产物必须是 JSON 数组: ${mapped}`)
  }
  const candidatesDoc = await readJson(candidates, '候选产物')
  if (candidatesDoc === null || typeof candidatesDoc !== 'object' || !Array.isArray(candidatesDoc.fields)) {
    throw new Error(`[parser_mapping_review] 候选产物缺少 fields 数组（应是 mapping_candidates.py 的候选 JSON）: ${candidates}`)
  }

  const displayNames = await loadDisplayNameMap()
  const entities = collectRuleEntities(mappedDoc, kind)
  const rawRows = buildRawRows(entities)
  const candidateIndex = buildCandidateIndex(candidatesDoc)
  const standards = await loadStandardOptions()

  const rows = rawRows.map((row) => {
    const standard = row.status === 'mapped' ? (displayNames.get(row.alias.toLowerCase()) ?? row.alias) : ''
    const candidate = candidateIndex.get(row.field)
    return {
      subrule: row.subrule,
      field: row.field,
      standard,
      status: row.status,
      evidence: row.status === 'mapped' ? deriveEvidence(row.field, standard, candidateIndex) : '',
      samples: mergeValueSamples(candidate?.profiles),
      hasValueMapping: row.hasValueMapping,
    }
  })

  const fieldCounts = new Map()
  for (const row of rows) {
    fieldCounts.set(row.subrule, (fieldCounts.get(row.subrule) ?? 0) + 1)
  }
  const subrules = [...fieldCounts.entries()].map(([name, fieldCount]) => ({ name, fieldCount }))

  // 灰区（#6）：每条出现过的子规则一份四字段值；config kind 的嵌套实体
  // 同样逐实体收集（键为实体名，与行身份同源）。
  const reserved = entities.map((entity) => ({
    subrule: entity.name,
    fields: collectReservedFields(entity),
  }))

  const matched = rows.filter((row) => row.status === 'mapped').length

  // #10 事件标注：每条子规则一行事件事实（名称/级别原样 + 对照技能目录的
  // 呈现状态 pending/pendingReason）；22 分类名单与级别联动表一并进模型
  // （插件只读呈现，不复制绑定表——测试钉死与技能 event_binding.py 一致）。
  const eventCatalog = await loadEventCatalog()
  const rawEntityByName = new Map()
  const walkRaw = (node) => {
    if (Array.isArray(node)) {
      for (const item of node) walkRaw(item)
      return
    }
    if (node === null || typeof node !== 'object') return
    if (typeof node.name === 'string' && !rawEntityByName.has(node.name)) rawEntityByName.set(node.name, node)
    for (const value of Object.values(node)) walkRaw(value)
  }
  if (kind === 'subrules') {
    for (const item of mappedDoc) {
      if (item !== null && typeof item === 'object' && typeof item.name === 'string') rawEntityByName.set(item.name, item)
    }
  } else {
    walkRaw(mappedDoc)
  }
  const events = entities.map((entity) => {
    const raw = rawEntityByName.get(entity.name) ?? entity
    const { eventName, eventLevel } = readEntityEvent(raw)
    // 呈现状态（非裁决）：缺值 → missing；值不在技能 22 名单 → invalid
    // （判定失败/宁缺勿错的残留，由技能目录对照得出，用户补判后落 delete+add）
    let pending = false
    let pendingReason = ''
    if (eventName === '') {
      pending = true
      pendingReason = 'missing'
    } else if (eventCatalog.levelOf(eventName) === undefined) {
      pending = true
      pendingReason = 'invalid'
    }
    return {
      subrule: entity.name,
      eventName,
      eventLevel,
      pending,
      pendingReason,
      prevEventName: eventName,
    }
  })

  return {
    status: 'ok',
    title: '标准字段映射表',
    kind,
    basis: { mapped, candidates, kind },
    subrules,
    rows,
    standards,
    reserved,
    events,
    eventCatalog: {
      threat: eventCatalog.threat,
      nonThreat: eventCatalog.nonThreat,
      threatLevel: eventCatalog.threatLevel,
      nonThreatLevel: eventCatalog.nonThreatLevel,
    },
    summary: {
      total: rows.length,
      matched,
      unmatched: rows.length - matched,
      eventsPending: events.filter((item) => item.pending).length,
    },
  }
}

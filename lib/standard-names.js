/**
 * 标准字段目录的展示级反查（host 半）。
 *
 * 映射后产物里归属映射四件的 `field` 是英文别名（平台原生写回形态），面板
 * 要显示的是中文系统属性名称。唯一源是技能自带的领域资产
 * `skills/parser-skills/assets/标准字段.txt`（TSV），这里只读它、只取展示
 * 所需两列——规格明文「标准字段目录读取技能自带的领域资产，不复制一份」。
 *
 * 边界（ADR-0001）：本模块不做任何判定。名字归一、黑名单、枚举短路、同义
 * 词桥接都在技能的 standard_catalog.py 里；这里的索引只服务「英文别名 →
 * 中文名」的显示换算，写回形态永远由脚本决定。
 */

import { readFile } from 'node:fs/promises'

/** 技能自带的标准字段表资产（随包发行，#4 已验证 link: 安装下 realpath 到本仓）。 */
export const STANDARD_FIELDS_ASSET = new URL(
  '../skills/parser-skills/assets/标准字段.txt',
  import.meta.url,
)

/** 与技能 standard_catalog.py 的 STANDARD_FIELD_COLUMNS 逐字一致（TSV 列序）。 */
const HEADER = '系统属性名称\t属性分类\t字段名称\t属性类型\t描述\t枚举值\t对象'
const COLUMN_COUNT = 7

/**
 * 解析标准字段表文本 → 展示所需的 {system, fieldName} 行集。
 * 与技能侧解析同规则：容忍 BOM、逐列 trim、空行跳过、表头不符大声失败。
 * @param {string} raw - 标准字段.txt 的全文。
 * @returns {{system: string, fieldName: string}[]}
 */
export function parseStandardFields(raw) {
  if (typeof raw !== 'string') {
    throw new TypeError('标准字段资产必须是 UTF-8 文本')
  }
  const lines = raw.split('\n').map((line) => line.trim()).filter((line) => line !== '')
  if (lines.length === 0) return []

  const header = lines[0]
    .replace(/^\uFEFF/, '')
    .split('\t')
    .map((column) => column.trim())
    .join('\t')
  if (header !== HEADER) {
    throw new Error(`标准字段资产表头不符（技能资产被改动或损坏）: ${header}`)
  }

  const rows = []
  for (const line of lines.slice(1)) {
    const columns = line.split('\t').map((column) => column.trim())
    while (columns.length < COLUMN_COUNT) columns.push('')
    rows.push({ system: columns[0], fieldName: columns[2] })
  }
  return rows
}

/**
 * 由解析出的行集构建英文别名 → 中文系统属性名称的展示索引。
 * 与技能 build_name_index 同语义：字段名称小写后 first-wins，空字段名跳过。
 * @param {{system: string, fieldName: string}[]} rows - parseStandardFields 的产物。
 * @returns {Map<string, string>} key 为小写英文别名。
 */
export function buildDisplayNameMap(rows) {
  const map = new Map()
  for (const row of rows) {
    if (row.fieldName === '') continue
    const key = row.fieldName.toLowerCase()
    if (!map.has(key)) map.set(key, row.system)
  }
  return map
}

/**
 * 加载随包资产的展示索引（parse + build 一步到位）。
 * @param {URL|string} [asset] - 资产路径，缺省用随包资产。
 * @returns {Promise<Map<string, string>>}
 */
export async function loadDisplayNameMap(asset = STANDARD_FIELDS_ASSET) {
  return buildDisplayNameMap(parseStandardFields(await readFile(asset, 'utf8')))
}

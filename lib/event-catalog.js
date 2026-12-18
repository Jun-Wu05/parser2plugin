/**
 * 事件目录读取器（host 半，票 #10）。
 *
 * 22 个事件分类名及其级别联动关系的展示级读取。唯一源是技能侧单一事实源
 * `skills/parser-skills/_shared/event_binding.py`（票 #1 规格增补：插件只读
 * 取与呈现，不复制这张绑定表）——这里从它的源码文本提取两组名单与两个
 * 级别常量，一致性由 test/event-catalog.test.mjs 的钉死测试把守（技能侧
 * 演进先红）。
 *
 * 边界（ADR-0001）：本模块不做任何判定。事件名称合法性的裁决在技能脚本
 * （add_fields.py 的 invalid_event_name 守卫）；levelOf 只服务「级别随事件
 * 名称联动展示」这一个 UI 呈现（规格：级别只展示联动结果，不可单独改）。
 */

import { readFile } from 'node:fs/promises'

/** 技能侧单一事实源（随包发行，skills.js 的 SKILLS_DIR_PATH 同源锚定方式）。 */
export const EVENT_BINDING_ASSET = new URL(
  '../skills/parser-skills/_shared/event_binding.py',
  import.meta.url,
)

/**
 * 提取一个元组常量的字符串成员（按声明行锚定，多行元组整体吃下；
 * 名字与 = 之间的类型注解（`tuple[str, ...]`）一并容忍）。
 * @param {string} raw - event_binding.py 全文。
 * @param {string} label - 常量名（如 'THREAT_EVENT_NAMES'）。
 * @returns {string[]}
 */
function extractTuple(raw, label) {
  const match = new RegExp(`${label}[^=]*=\\s*\\(([^)]*)\\)`, 's').exec(raw)
  if (match === null) {
    throw new Error(`[parser2plugin] 事件绑定源里找不到 ${label}（技能源码形状变了？）`)
  }
  return [...match[1].matchAll(/"([^"]+)"/g)].map((item) => item[1])
}

/**
 * 解析 event_binding.py 文本 → 事件目录。
 * 与钉死测试同规则提取；任何形状不符大声失败（不猜不编）。
 * @param {string} raw - event_binding.py 的全文。
 * @returns {{threat: string[], nonThreat: string[], levelOf: (name: string) => string|undefined}}
 */
export function parseEventCatalog(raw) {
  if (typeof raw !== 'string') {
    throw new TypeError('事件绑定源必须是 UTF-8 文本')
  }
  const threat = extractTuple(raw, 'THREAT_EVENT_NAMES')
  const nonThreat = extractTuple(raw, 'NON_THREAT_EVENT_NAMES')
  if (threat.length === 0) {
    throw new Error('[parser2plugin] 事件绑定源的威胁组名单应非空（技能源码形状变了？）')
  }
  if (nonThreat.length === 0) {
    throw new Error('[parser2plugin] 事件绑定源的非威胁组名单应非空（技能源码形状变了？）')
  }
  const threatLevel = /THREAT_EVENT_LEVEL\s*=\s*"([^"]+)"/.exec(raw)
  const nonThreatLevel = /NON_THREAT_EVENT_LEVEL\s*=\s*"([^"]+)"/.exec(raw)
  if (threatLevel === null || nonThreatLevel === null) {
    throw new Error('[parser2plugin] 事件绑定源里找不到级别常量（技能源码形状变了？）')
  }
  const levelByName = new Map([
    ...threat.map((name) => [name, threatLevel[1]]),
    ...nonThreat.map((name) => [name, nonThreatLevel[1]]),
  ])
  return {
    threat,
    nonThreat,
    threatLevel: threatLevel[1],
    nonThreatLevel: nonThreatLevel[1],
    /** 级别联动查表（展示用）；名单外 undefined——非法值的裁决在技能脚本。 */
    levelOf(name) {
      return levelByName.get(name)
    },
  }
}

/**
 * 加载随包事件目录（读技能单一事实源）。
 * @returns {Promise<{threat: string[], nonThreat: string[], levelOf: Function}>}
 */
export async function loadEventCatalog() {
  return parseEventCatalog(await readFile(EVENT_BINDING_ASSET, 'utf8'))
}

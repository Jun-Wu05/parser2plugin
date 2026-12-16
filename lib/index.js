/**
 * parser2plugin —— host 半（node 侧）。
 *
 * 只做一件事：向工具注册表交一个纯数据工具定义 `parser_mapping_review`。
 * 这个模块**不导入任何框架包**（`@deepseek-ai/dsh-tools` 等一律不碰）：
 * 注册表本来就认这种形状（name / description / parameters / output / execute），
 * 而一旦把工具包写进依赖清单，安装时就会多装一份工具包，注册时用的不是宿主手里
 * 那一份，全部工具调用会一起失败。这条经验来自已装插件 dsh-mattpocock-skills-deck
 * 的 lib/platform/deckToolsRow.js，本插件沿用同一姿态。
 *
 * 边界（ADR-0001）：这里没有任何判定规则。占用裁决、黑名单、歧义、带值映射拦截
 * 全在 `skills/parser-skills` 的 Python 脚本里，插件只负责把结果搬到人面前。
 */

import { bundledSkillProvider } from './skills.js'
import { reviewFromPaths } from './mapping-review.js'

export const name = 'parser2plugin'

/** 等工具与技能服务就绪再注册；注销由框架在插件 fiber 释放时负责。 */
export const inject = ['tools', 'skills']

/** 工具 wire name。client 半（lib/client.js 的 TOOL_NAME）必须逐字用它定址——两半分属不同 bundle 无法共享常量，靠 test/plugin.test.mjs 钉死；写错不报错、只是永不命中。 */
export const TOOL_NAME = 'parser_mapping_review'

const PARAMETERS = {
  mapped: {
    type: 'string',
    description:
      '映射后产物 JSON 的路径：白板路径收口产出的「映射后子规则 JSON」，或配置路径收口产出的「映射后配置 JSON」（mapping_finalize.py 的 output 路径）。',
  },
  candidates: {
    type: 'string',
    description: '候选产物 JSON 的路径（mapping_candidates.py 的候选单）——样例与匹配依据的来源。',
  },
  kind: {
    type: 'string',
    description: "产物形态：'subrules'（映射后子规则）或 'config'（映射后配置）。",
  },
}

const SAMPLE = {
  type: 'object',
  properties: {
    value: { type: 'string' },
    count: { type: 'number' },
    source: { type: 'string' },
  },
  required: ['value', 'count', 'source'],
  additionalProperties: false,
}

const ROW = {
  type: 'object',
  properties: {
    subrule: { type: 'string' },
    field: { type: 'string' },
    standard: { type: 'string' },
    status: { type: 'string', enum: ['mapped', 'unmatched'] },
    evidence: { type: 'string' },
    samples: { type: 'array', items: SAMPLE },
  },
  required: ['subrule', 'field', 'standard', 'status', 'evidence', 'samples'],
  additionalProperties: false,
}

const SUBRULE = {
  type: 'object',
  properties: {
    name: { type: 'string' },
    fieldCount: { type: 'number' },
  },
  required: ['name', 'fieldCount'],
  additionalProperties: false,
}

const SUMMARY = {
  type: 'object',
  properties: {
    total: { type: 'number' },
    matched: { type: 'number' },
    unmatched: { type: 'number' },
  },
  required: ['total', 'matched', 'unmatched'],
  additionalProperties: false,
}

const OUTPUT_SCHEMA = {
  type: 'object',
  properties: {
    status: { type: 'string' },
    title: { type: 'string' },
    kind: { type: 'string', enum: ['subrules', 'config'] },
    subrules: { type: 'array', items: SUBRULE },
    rows: { type: 'array', items: ROW },
    summary: SUMMARY,
  },
  required: ['status', 'title', 'kind', 'subrules', 'rows', 'summary'],
  additionalProperties: false,
}

/** 工具定义：交出去之后不可改（注册借用的是这份只读定义）。 */
const DEFINITION = {
  name: TOOL_NAME,
  description:
    '打开标准字段映射表（只读）：读映射收口后的两份技能产物，逐行展示 原始字段/样例/当前标准字段/匹配依据/状态，'
    + '支持子规则切换、搜索、状态筛选与分页。不做判定、不写产物；改判与清除由后续草稿能力承担。',
  parameters: PARAMETERS,
  timeoutMs: 60_000,
  output: {
    schema: OUTPUT_SCHEMA,
    render(_args, value) {
      // 摘要行（模型可见 + 卡片首行）：前 5 行映射 + 未匹配数——不用翻长文本就知道结果大概对不对
      const mapped = value.rows.filter((row) => row.status === 'mapped')
      const head = mapped
        .slice(0, 5)
        .map((row) => `${row.field}→${row.standard}`)
        .join('、')
      const lead = head === '' ? '' : `${head}；`
      return [{
        type: 'text',
        text: `${value.title}：${lead}共 ${value.summary.total} 行，已映射 ${value.summary.matched}、未匹配 ${value.summary.unmatched}`,
      }]
    },
    // UI 卡片要的是模型可见内容装不下的结构化事实；表模型本身就是那份事实，
    // 回放（历史会话只读快照）只靠这一份。meta 与 value 同体。
    presentationMeta(_args, value) {
      return value
    },
  },
  async execute(args) {
    return reviewFromPaths(args ?? {})
  },
}

/**
 * 插件主体。工具或技能服务缺失时大声失败——inject 声明了它们，框架本应保证就绪，
 * 静默跳过会让人以为插件装好了却在会话里找不到工具/技能。
 * @param ctx - 宿主 cordis 上下文。
 */
export function apply(ctx) {
  if (ctx === null || ctx === undefined || ctx.tools === undefined || typeof ctx.tools.register !== 'function') {
    throw new Error('[parser2plugin] 工具服务不在，插件起不来（inject 声明了 tools，框架本应保证就绪）。')
  }
  if (ctx.skills === undefined || typeof ctx.skills.registerProvider !== 'function') {
    throw new Error('[parser2plugin] 技能服务不在，插件起不来（inject 声明了 skills，框架本应保证就绪）。')
  }
  ctx.tools.register(DEFINITION)
  ctx.skills.registerProvider(() => bundledSkillProvider(ctx))
}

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

export const name = 'parser2plugin'

/** 等工具与技能服务就绪再注册；注销由框架在插件 fiber 释放时负责。 */
export const inject = ['tools', 'skills']

/** 工具 wire name。client 半（lib/client.js 的 TOOL_NAME）必须逐字用它定址——两半分属不同 bundle 无法共享常量，靠 test/plugin.test.mjs 钉死；写错不报错、只是永不命中。 */
export const TOOL_NAME = 'parser_mapping_review'

const PARAMETERS = {
  note: {
    type: 'string',
    description: '回显到面板顶部的一句话。本工具此刻不做任何判定、不读写任何产物，只验证通路。',
  },
}

const ROW = {
  type: 'object',
  properties: {
    original: { type: 'string' },
    standard: { type: 'string' },
  },
  required: ['original', 'standard'],
  additionalProperties: false,
}

const OUTPUT_SCHEMA = {
  type: 'object',
  properties: {
    status: { type: 'string' },
    title: { type: 'string' },
    note: { type: 'string' },
    rows: { type: 'array', items: ROW },
  },
  required: ['status', 'title', 'note', 'rows'],
  additionalProperties: false,
}

/**
 * 由模型参数算出规范返回值。纯函数——同样的 args 永远给同样的值。
 * @param args - 已由注册表冻结的参数对象。
 * @returns 与 OUTPUT_SCHEMA 一致的值。
 */
function reviewValue(args) {
  const note = args !== null && typeof args === 'object' && typeof args.note === 'string' ? args.note : ''
  return {
    status: 'placeholder',
    title: '标准字段映射表',
    note,
    rows: [],
  }
}

/** 工具定义：交出去之后不可改（注册借用的是这份只读定义）。 */
const DEFINITION = {
  name: TOOL_NAME,
  description:
    '打开标准字段映射表。当前是通路骨架：只回一块静态面板，不做判定、不写产物；真正的映射与写回由后续切片接上 parser-skills 脚本。',
  parameters: PARAMETERS,
  timeoutMs: 60_000,
  output: {
    schema: OUTPUT_SCHEMA,
    render(_args, value) {
      const head = value.note ? `${value.title}：${value.note}` : value.title
      return [{ type: 'text', text: `${head}（status=${value.status}，${value.rows.length} 行）` }]
    },
    // UI 卡片要的是模型可见内容装不下的结构化事实；回放时只靠这一份。
    presentationMeta(_args, value) {
      return {
        status: value.status,
        title: value.title,
        note: value.note,
        rowCount: value.rows.length,
      }
    },
  },
  async execute(args) {
    return reviewValue(args)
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

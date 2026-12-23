/**
 * parser2plugin —— host 半（node 侧）。
 *
 * 只做三件事：向工具注册表交一个纯数据工具定义 `parser_mapping_review`、
 * 向技能注册表挂随包提供方、在 /api/p2p 挂草稿通道（#6）。这个模块**不导入
 * 任何框架包**（`@deepseek-ai/dsh-tools` 等一律不碰）：注册表本来就认这种
 * 形状（name / description / parameters / output / execute），而一旦把工具
 * 包写进依赖清单，安装时就会多装一份工具包，注册时用的不是宿主手里那一份，
 * 全部工具调用会一起失败。这条经验来自已装插件 dsh-mattpocock-skills-deck
 * 的 lib/platform/deckToolsRow.js，本插件沿用同一姿态。
 *
 * 边界（ADR-0001）：这里没有任何判定规则。占用裁决、歧义拦截全在
 * `skills/parser-skills` 的 Python 脚本里；黑名单与带值映射的拒绝在技能
 * mapping_adjust.py 守卫链（插件侧仅有 UI 供能性镜像，见 lib/client.js
 * 头注释，镜像与技能源码的一致性由钉死测试把守）。草稿服务（lib/draft.js）
 * 纯内存零落盘——草稿不是产物。
 */

import { bundledSkillProvider } from './skills.js'
import { reviewFromPaths } from './mapping-review.js'
import { createDraftService } from './draft.js'
import { createApplyService } from './apply.js'
import { runSkillScript } from './executor.js'
import { createPreflight } from './preflight.js'
import { createRpcHandler, registerRpcRoute } from './rpc.js'

export const name = 'parser2plugin'

/**
 * 顶层只声明硬依赖（缺了插件起不来）。connection 是 web 侧服务（headless
 * profile 没有），不能进顶层 inject——否则无头组合里插件永远 pending
 * （#6 真机验收抓到）；它走 apply 内的运行时注入，取不到就降级只读。
 */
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
    hasValueMapping: { type: 'boolean' },
  },
  required: ['subrule', 'field', 'standard', 'status', 'evidence', 'samples', 'hasValueMapping'],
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
    eventsPending: { type: 'number' },
  },
  required: ['total', 'matched', 'unmatched'],
  additionalProperties: false,
}

/** #6：产物基准（草稿服务的键控依据）。 */
const BASIS = {
  type: 'object',
  properties: {
    mapped: { type: 'string' },
    candidates: { type: 'string' },
    kind: { type: 'string', enum: ['subrules', 'config'] },
  },
  required: ['mapped', 'candidates', 'kind'],
  additionalProperties: false,
}

/** #6：标准字段目录两列（下拉数据源，黑名单四字段已滤）。 */
const STANDARD_OPTION = {
  type: 'object',
  properties: {
    system: { type: 'string' },
    fieldName: { type: 'string' },
  },
  required: ['system', 'fieldName'],
  additionalProperties: false,
}

/** #6：灰区字段（专属链路持有，不参与改判与清除）。 */
const RESERVED_FIELD = {
  type: 'object',
  properties: {
    name: { type: 'string' },
    value: { type: 'string' },
  },
  required: ['name', 'value'],
  additionalProperties: false,
}

const RESERVED = {
  type: 'object',
  properties: {
    subrule: { type: 'string' },
    fields: { type: 'array', items: RESERVED_FIELD },
  },
  required: ['subrule', 'fields'],
  additionalProperties: false,
}

/** #10：事件标注行（每条子规则一行事件事实 + 对照技能目录的呈现状态）。 */
const EVENT_ROW = {
  type: 'object',
  properties: {
    subrule: { type: 'string' },
    eventName: { type: 'string' },
    eventLevel: { type: 'string' },
    pending: { type: 'boolean' },
    pendingReason: { type: 'string', enum: ['', 'missing', 'invalid'] },
    prevEventName: { type: 'string' },
  },
  required: ['subrule', 'eventName', 'eventLevel', 'pending', 'pendingReason', 'prevEventName'],
  additionalProperties: false,
}

/** #10：22 分类名单与级别联动（插件只读呈现技能单一事实源，不复制绑定表）。 */
const EVENT_CATALOG = {
  type: 'object',
  properties: {
    threat: { type: 'array', items: { type: 'string' } },
    nonThreat: { type: 'array', items: { type: 'string' } },
    threatLevel: { type: 'string' },
    nonThreatLevel: { type: 'string' },
  },
  required: ['threat', 'nonThreat', 'threatLevel', 'nonThreatLevel'],
  additionalProperties: false,
}

const OUTPUT_SCHEMA = {
  type: 'object',
  properties: {
    status: { type: 'string' },
    title: { type: 'string' },
    kind: { type: 'string', enum: ['subrules', 'config'] },
    basis: BASIS,
    subrules: { type: 'array', items: SUBRULE },
    rows: { type: 'array', items: ROW },
    standards: { type: 'array', items: STANDARD_OPTION },
    reserved: { type: 'array', items: RESERVED },
    events: { type: 'array', items: EVENT_ROW },
    eventCatalog: EVENT_CATALOG,
    summary: SUMMARY,
  },
  required: ['status', 'title', 'kind', 'basis', 'subrules', 'rows', 'standards', 'reserved', 'summary'],
  additionalProperties: false,
}

/** 工具定义：交出去之后不可改（注册借用的是这份只读定义）。 */
const DEFINITION = {
  name: TOOL_NAME,
  description:
    '打开标准字段映射表：读映射收口后的两份技能产物，逐行展示 原始字段/样例/当前标准字段/匹配依据/状态，'
    + '支持子规则切换、搜索、状态筛选与分页；行内可改判与清除（攒成草稿，跨刷新恢复，可丢弃），'
    + '标准字段下拉可检索（中英文名互通）。工具本身不做判定、不写产物；'
    + '面板上的「应用」按钮把草稿交给技能 mapping_adjust.py 落盘出新的正式产物（旧产物不变）。'
    + '宽面板另带「事件标注」页签（事件标注确认表）：逐子规则展示事件名称与联动的事件级别，'
    + '待人工确认（判定失败/宁缺勿错）的子规则可直接补判，改标注自动落成「先删绑定对、再重新标注」两步'
    + '（field-adjust 脚本族），与字段改动共用同一份草稿与应用。'
    + '调用后的 UI 形态（如实转告用户，勿编造位置）：实时产出会自动在右侧边栏拉起「标准字段映射表」'
    + '页签，输入框上方也常驻胶囊入口；点胶囊拉起右栏页签（宿主无右栏服务时直开宽表模态），'
    + '页签内「打开大表」进入置顶弹出的宽表面板（模态）；工具行摘要卡片在对话的工具调用行里'
    + '（历史会话回放也在，点「展开表格」直开模态）。宿主没有右侧边栏时退化为卡片 + 模态。',
  parameters: PARAMETERS,
  timeoutMs: 60_000,
  output: {
    schema: OUTPUT_SCHEMA,
    render(_args, value) {
      // 摘要行（模型可见 + 卡片首行）：前 5 行映射 + 未匹配数 + 事件待确认数
      // ——不用翻长文本就知道结果大概对不对、还有哪些要人工处理
      const mapped = value.rows.filter((row) => row.status === 'mapped')
      const head = mapped
        .slice(0, 5)
        .map((row) => `${row.field}→${row.standard}`)
        .join('、')
      const lead = head === '' ? '' : `${head}；`
      const eventsPending = typeof value.summary.eventsPending === 'number' ? value.summary.eventsPending : 0
      const eventLead = eventsPending > 0 ? `事件标注待人工确认 ${eventsPending} 条` : ''
      const tail = [eventLead].filter((part) => part !== '').join('，')
      return [{
        type: 'text',
        text: `${value.title}：${lead}共 ${value.summary.total} 行，已映射 ${value.summary.matched}、未匹配 ${value.summary.unmatched}`
          + (tail === '' ? '' : `；${tail}（事件标注页签可补判）`),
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
 * connection 例外（#6）：通道挂不上只降级（面板只读 + 提示），不炸插件——
 * 对齐规格「接缝不可用时降级为只读」的工具边界决策。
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

  // #6 草稿通道 + #7 应用 + #9 三级探测：host 内存草稿服务 + 应用服务
  // （真脚本执行接缝）+ preflight（三级探测：解释器→依赖→离线装 wheel；
  // 首次需要时触发——面板拉环境状态或首次应用前，结论缓存进 host 进程）
  // + /api/p2p 精确路由（env.status 供面板环境状态 chip）。
  // connection 是 web 侧服务（headless 没有）——运行时注入（deck 同款
  // ctx.inject(['connection'], …) 姿势），服务不出现就降级只读。
  // 注册结果只影响面板可编辑性（client 半探测 draft.get 探路），
  // 工具与技能注册不受任何影响。
  const draft = createDraftService()
  const preflight = createPreflight()
  const apply = createApplyService({ draft, runAdjust: runSkillScript, preflight })
  const rpc = createRpcHandler({ draft, apply, preflight })
  const reportDegraded = (reason) => {
    // 降级事实走宿主日志（cordis 惯例 ctx.logger），没有 logger 服务的宿主
    // 退回 console；不 throw（见函数头注释）。
    const warn = `[parser2plugin] 草稿通道未挂上（${reason ?? 'unknown'}），面板将以只读模式运行`
    if (ctx !== null && typeof ctx === 'object' && ctx.logger !== undefined && typeof ctx.logger.warn === 'function') {
      ctx.logger.warn(warn)
    } else {
      console.warn(warn)
    }
  }
  const mountRpc = () => {
    const registration = registerRpcRoute(ctx, rpc)
    if (!registration.ok) reportDegraded(registration.reason)
  }
  try {
    if (typeof ctx.inject === 'function') {
      // 运行时注入：connection 服务出现（或确认不出现）时再挂通道。
      // 老宿主没有 ctx.inject 就立刻试一次。
      ctx.inject(['connection'], mountRpc)
    } else {
      mountRpc()
    }
  } catch {
    mountRpc()
  }
}

import { resolve as resolvePath } from 'node:path'

/**
 * 草稿服务（host 半，票 #6）。
 *
 * 草稿 = 带幂等键的操作集 + 单调递增的版本号 + 依据的正式产物引用（basis）。
 * 纯内存 Map（用户裁决 2026-12-17）：页面刷新不杀宿主进程，跨刷新恢复天然
 * 满足；宿主重启丢草稿（验收未要求跨重启）。零文件写入——草稿不是产物
 * （ADR-0001 第三条不变式），本模块没有任何落盘面。
 *
 * 服务保持哑：
 * - 不做占用判断（一对一占用是技能 mapping_adjust.py 的裁决，#8 才做交互）；
 * - 不做基线对比（「已改 N 项」由 client 对照手上的表模型计算——判定零复制）；
 * - 改回原值的操作留在草稿里（应用时按技能语义是幂等 no-op，不预判）。
 *
 * 键控：以 basis.mapped（resolve 后的映射后产物路径）为基准键——同一份
 * 产物在不同会话里编辑的是同一份草稿（用户裁决：语义连贯，不做会话隔离）。
 * 路径归一用 node:path.resolve：相对/绝对、正/反斜杠写法不同的同一文件
 * 落到同一个键。
 */

/** 操作的合法动作（#10 增 setEvent：事件标注操作，键 = 子规则）。 */
const ACTIONS = new Set(['set', 'clear', 'setEvent'])

/**
 * 归一化 basis：只取三字段；mapped/candidates 解析为绝对路径（比较用）。
 * 草稿服务与应用服务共用（键语义单一来源，#7 起导出）。
 * @param {{mapped: string, candidates: string, kind: string}} basis
 * @returns {{mapped: string, candidates: string, kind: string, key: string}}
 */
export function normalizeBasis(basis) {
  if (basis === null || typeof basis !== 'object' || Array.isArray(basis)) {
    throw new Error('[parser2plugin] 草稿基准（basis）必须是 {mapped, candidates, kind} 对象')
  }
  const { mapped, candidates, kind } = basis
  if (typeof mapped !== 'string' || mapped === '') {
    throw new Error('[parser2plugin] 草稿基准缺少 mapped（映射后产物路径）')
  }
  if (typeof candidates !== 'string' || candidates === '') {
    throw new Error('[parser2plugin] 草稿基准缺少 candidates（候选产物路径）')
  }
  if (kind !== 'subrules' && kind !== 'config') {
    throw new Error(`[parser2plugin] 草稿基准 kind 必须是 subrules / config，收到: ${JSON.stringify(kind)}`)
  }
  return {
    mapped: resolvePath(mapped),
    candidates: resolvePath(candidates),
    kind,
    key: resolvePath(mapped),
  }
}

/**
 * 归一化一条操作：未知 action / set 缺 standard / 行身份缺失大声失败。
 * #10 setEvent：事件标注操作——键空间独立于字段操作（前缀 `event|` 区分），
 * 一条子规则一个事件名称（换名 = 替换不是叠加）；prevEventName 可缺
 * （补判行没有原值）。
 * @returns {{key: string, subrule: string, field: string, action: string, standard?: string, alias?: string, eventName?: string, prevEventName?: string}}
 */
function normalizeOp(op) {
  if (op === null || typeof op !== 'object' || Array.isArray(op)) {
    throw new Error('[parser2plugin] 草稿操作必须是对象')
  }
  const { subrule, field, action } = op
  if (typeof subrule !== 'string' || subrule === '') {
    throw new Error('[parser2plugin] 草稿操作缺少 subrule（行身份的一半）')
  }
  if (typeof field !== 'string' || field === '') {
    throw new Error('[parser2plugin] 草稿操作缺少 field（行身份的另一半）')
  }
  if (!ACTIONS.has(action)) {
    throw new Error(`[parser2plugin] 草稿操作 action 必须是 set / clear / setEvent，收到: ${JSON.stringify(action)}`)
  }
  // 键空间：事件操作独立前缀——同子规则下 field=事件名称 的事件意图与
  // 字段意图互不顶替（技能侧对事件名称的 set/clear 本就拒绝，字段键里
  // 不会出现它，前缀只是把「同子规则」的两种意图各留一席）。
  const entry = {
    key: action === 'setEvent' ? `event|${subrule}` : `${subrule}|${field}`,
    subrule,
    field,
    action,
  }
  if (action === 'set') {
    if (typeof op.standard !== 'string' || op.standard === '') {
      throw new Error('[parser2plugin] set 操作缺少 standard（目标标准字段中文名）')
    }
    entry.standard = op.standard
    // alias 可缺：应用时由技能从目录解析写回形态（英文别名），插件不参与归一。
    if (typeof op.alias === 'string' && op.alias !== '') entry.alias = op.alias
  }
  if (action === 'setEvent') {
    if (typeof op.eventName !== 'string' || op.eventName === '') {
      throw new Error('[parser2plugin] setEvent 操作缺少 eventName（22 分类名之一）')
    }
    entry.eventName = op.eventName
    // prevEventName 可缺（补判行无原值）；带了就原样保留（应用结果的前后值展示）。
    if (typeof op.prevEventName === 'string') entry.prevEventName = op.prevEventName
  }
  return entry
}

/** 键序稳定的操作快照（Map 保插入序）；key 是 Map 键控细节，不外泄。 */
function snapshot(draft) {
  return {
    version: draft.version,
    ops: [...draft.ops.values()].map(({ key, ...op }) => op),
  }
}

/** 草稿的空态：v0 无操作（get 的未知基准返回值，不是 null）。 */
const EMPTY = () => ({ version: 0, ops: [] })

/**
 * 创建草稿服务。每个宿主进程一份（lib/index.js apply 时建，闭包持 Map）。
 * @returns {{get: Function, edit: Function, discard: Function}}
 */
export function createDraftService() {
  const drafts = new Map()

  return {
    /**
     * 读取草稿。未知基准返回 {version: 0, ops: []}。
     * @returns {{version: number, ops: object[]}}
     */
    get(basis) {
      const normalized = normalizeBasis(basis)
      const draft = drafts.get(normalized.key)
      return draft === undefined ? EMPTY() : snapshot(draft)
    },

    /**
     * 计入一条操作（幂等键 = 子规则|原始字段名）。
     * 同 key 同 payload → 同版本；同 key 异 payload → 替换 + 版本 +1。
     * @returns {{version: number, ops: object[]}}
     */
    edit(basis, op) {
      const normalized = normalizeBasis(basis)
      const entry = normalizeOp(op)
      let draft = drafts.get(normalized.key)
      if (draft === undefined) {
        draft = { basis: normalized, version: 0, ops: new Map() }
        drafts.set(normalized.key, draft)
      }
      const existing = draft.ops.get(entry.key)
      const samePayload =
        existing !== undefined
        && existing.action === entry.action
        && existing.standard === entry.standard
        && existing.alias === entry.alias
        && existing.eventName === entry.eventName
        && existing.prevEventName === entry.prevEventName
      if (!samePayload) {
        draft.ops.set(entry.key, entry)
        draft.version += 1
      }
      return snapshot(draft)
    },

    /**
     * 丢弃整份草稿：清空操作、版本归零。不产生任何正式产物（无落盘面）。
     * @returns {{version: number, ops: object[]}} 丢弃后的状态（恒 v0 空）
     */
    discard(basis) {
      const normalized = normalizeBasis(basis)
      drafts.delete(normalized.key)
      return EMPTY()
    },
  }
}

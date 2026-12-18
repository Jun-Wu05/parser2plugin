/**
 * 应用编排（host 半，票 #7；#8 两段式；#9 preflight 与降级回传）。
 *
 * 把行级草稿（幂等键 = 子规则|原始字段名，lib/draft.js）展开成
 * mapping_adjust.py 的调用序列，再把脚本的结论翻译回行级结果。
 * 边界（ADR-0001）：这里没有任何判定规则——占用、黑名单、歧义、带值映射
 * 拦截全部由技能脚本裁决；本模块只做无损翻译：
 * - 编排（planCalls）：按子规则分组，每子规则一次调用（--target 收窄，
 *   缺省全局生效会误伤未在草稿里的同名行）；组内 clear 与 set 同命令。
 * - 错误映射（mapRejection）：脚本拒绝是整单的 {status:'error', code,
 *   message}；按 message 中出现的草稿字段名映射回行，匹配不到整批标红。
 *   code→去处文案是翻译不是判定（裁决仍在脚本，插件不预判）。
 * - 执行（createApplyService）：串接草稿服务与命令执行接缝；成功自动丢弃
 *   草稿并回传脚本落的产物路径（命名完全由技能承担）；被拒草稿原样保留。
 * - #9 降级回传：preflight 判缺解释器时零执行直接降级；执行接缝抛错时
 *   同样降级——两者都回传变更集（changeset）与逐条 CLI 命令（commands），
 *   命令与正常应用同一编排（两段式 + 链式衔接），agent 或用户复制即可走
 *   命令行。缺依赖（openpyxl）**不**降级：apply 链路不依赖它（#9 探针
 *   实证，mapping_adjust 走 JSON+Base64，不 import openpyxl）。
 */

import { normalizeBasis } from './draft.js'
import { bundledSkillPath } from './executor.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, parse } from 'node:path'

/** 应用走的技能脚本（相对技能基目录；执行接缝负责定位）。 */
const ADJUST_SCRIPT = 'field-mapping/scripts/mapping_adjust.py'

/** 技能缺省产物后缀（_shared/report.py DEFAULT_OUTPUT_SUFFIXES['adjusted']；与技能实际行为的钉死测试在 executor.test）。 */
const ADJUSTED_SUFFIX = '_归属调整.json'

/**
 * 技能对「归属调整」产物的缺省命名：输入同目录 + 输入 stem + 后缀
 * （_shared/report.py default_output_path 的规则，stem 含内部点号）。
 * 多子规则链式衔接时末次调用必须显式给 --output（输入已换成了链式中间
 * 产物，技能缺省会跟着中间产物走），按此函数保持与技能缺省完全一致。
 * @param {string} inputPath - 原映射后产物路径（应用的 --input）
 * @returns {string}
 */
export function defaultAdjustedOutputPath(inputPath) {
  return join(dirname(inputPath), parse(inputPath).name + ADJUSTED_SUFFIX)
}

/**
 * 把草稿操作按子规则分组展开成调用计划（#8：两段式）。
 *
 * 每个子规则一次调用：草稿的行身份是（子规则|原始字段名），mapping_adjust
 * 的目标寻址是字段级且缺省跨子规则全局生效——不按 --target 收窄会把行级
 * 意图放大成全局操作（误伤其他子规则的同名字段）。
 *
 * **两段式（#8，规格「按先清除、后设置的确定顺序展开」）**：全部 clear
 * 调用在前、全部 set 调用在后，两段各自按子规则首现顺序。技能占用守卫
 * 按调整前状态评估、同批 clear 不解锁（mapping_schema.md §6）——同一条
 * 命令里的 clear+set 挤在一起，set 的目标若是被清占用者就必被拒；拆成
 * 链上两次调用后，set 段按 clear 段累积后的状态评估，占用已释放即通过
 * （替换确认 = clear 占用者 + set 新目标，正是靠这条通路落地）。同一行
 * 只会剩一种意图（幂等键替换），组内不会既 set 又 clear 同一字段。
 *
 * @param {{subrule: string, field: string, action: string, standard?: string}[]} ops
 * @returns {{target: string, sets: {field: string, standard: string}[], clears: string[]}[]}
 */
export function planCalls(ops) {
  if (!Array.isArray(ops)) {
    throw new Error('[parser2plugin] 草稿操作列表必须是数组')
  }
  const clearGroups = new Map()
  const setGroups = new Map()
  for (const op of ops) {
    const groups = op.action === 'set' ? setGroups : clearGroups
    let group = groups.get(op.subrule)
    if (group === undefined) {
      group = { target: op.subrule, sets: [], clears: [] }
      groups.set(op.subrule, group)
    }
    if (op.action === 'set') {
      group.sets.push({ field: op.field, standard: op.standard })
    } else {
      group.clears.push(op.field)
    }
  }
  return [...clearGroups.values(), ...setGroups.values()]
}

/**
 * 错误码 → 去处文案（翻译不是判定：裁决与报错全在技能脚本，插件不预判，
 * 只把脚本的结论译成「下一步去哪」；未知码走兜底）。
 */
const GUIDANCE = {
  invalid_input: '按报错信息修正草稿后重新应用；若涉及值映射，先走枚举子模块的取消映射再改判',
  reserved_field_rejected: '审计锚点/链路持有字段不参与手动调整；改事件名称/级别走字段调整的删除+添加两步',
  mapping_target_occupied: '目标标准字段仍被占用：草稿里没有清掉占用者的归属（注意占用者可能在其他子规则）——在标准字段映射表里选中该目标走替换确认、或先清除占用行、或更换目标',
  field_not_found: '核对草稿行的字段名与产物中的原始字段名是否一致',
  field_name_ambiguous: '该名字命中多个字段：改用唯一确定的原始字段名',
  mapping_not_found: '目标行本无可清的归属标注；确认该行是否已在别处清过',
  rule_name_not_found: '子规则名与产物不一致：重新打开映射表核对',
  config_required: '输入产物文件缺失：重新打开映射表核对路径',
  invalid_config: '输入产物文件不可读或格式不符：重新打开映射表核对路径',
}

const GUIDANCE_FALLBACK = '脚本拒绝了本次应用：按报错信息修正草稿后重试，或改用命令行手动调整'

/**
 * needle 在 message 中的全部出现区间。
 * @returns {[number, number][]}
 */
function spansOf(message, needle) {
  const spans = []
  let index = message.indexOf(needle)
  while (index !== -1) {
    spans.push([index, index + needle.length])
    index = message.indexOf(needle, index + 1)
  }
  return spans
}

/**
 * 子串去误标：短针的**每次出现**都落在某个更长针的出现区间内时，它只是
 * 长针的一部分（uid 出现在 uid_x 里），不是独立点名——压制它。
 * 短针有任一次独立出现（清单式报错「uid、uid_x」）则保留。
 */
function suppressedByLonger(message, needle, longerNeedles) {
  const spans = spansOf(message, needle)
  if (spans.length === 0) return true
  const longSpans = []
  for (const longer of longerNeedles) {
    for (const span of spansOf(message, longer)) longSpans.push(span)
  }
  return spans.every(([start, end]) =>
    longSpans.some(([longStart, longEnd]) => start >= longStart && end <= longEnd))
}

/**
 * 把一次被拒调用的脚本错误映射回行级标红。
 *
 * 脚本拒绝是整单的 {status:'error', code, message}，message 为自由文本；
 * 草稿行按 message 中出现的字段名（set 还比对标准字段名——占用拒绝的
 * message 只出现标准名与占用者，不出现 set 目标的原始名）匹配回行；
 * 字段名互为子串时按出现区间判定谁被真正点名（uid 不因 uid_x 误标）；
 * 匹配不到任何行时整批标红（兜底，宁可多标不漏标）。
 *
 * **已知脆弱点（有意接受）**：行匹配依赖脚本 message 的措辞会点出目标
 * 字段名/标准字段名（mapping_adjust.py 守卫链的现状如此）。技能侧改措辞
 * 时行级定位会退化为整批标红——兜底路径安全，且技能脚本不属于本插件的
 * 改动面（ADR-0001）；让错误负载携带结构化行身份需改技能脚本，越界不做。
 * 同理，占用报错点名的「占用者」若恰与同批另一行同名，那一行也会被标红
 * （自由文本里分不出角色）——横幅带完整报错原文，误标的代价只是多看一眼。
 *
 * @param {{code: string, message: string}} rejection - 脚本 stdout 的错误负载
 * @param {{subrule: string, field: string, action: string, standard?: string}[]} ops - 被拒批次的草稿操作
 * @returns {{rows: {subrule: string, field: string}[], guidance: string}}
 */
export function mapRejection(rejection, ops) {
  const code = typeof rejection?.code === 'string' ? rejection.code : ''
  const message = typeof rejection?.message === 'string' ? rejection.message : ''
  // 命中的针：字段名优先（行身份），set 行退而比对标准字段名（占用拒绝只点名标准名）
  const hits = []
  for (const op of ops) {
    const needle = message.includes(op.field)
      ? op.field
      : (op.standard !== undefined && message.includes(op.standard) ? op.standard : null)
    if (needle !== null) hits.push({ op, needle })
  }
  const matched = hits
    .filter(({ needle }) => {
      const longer = hits.filter((hit) => hit.needle.length > needle.length).map((hit) => hit.needle)
      return !suppressedByLonger(message, needle, longer)
    })
    .map(({ op }) => ({ subrule: op.subrule, field: op.field }))
  const rows = matched.length > 0 ? matched : ops.map((op) => ({ subrule: op.subrule, field: op.field }))
  return { rows, guidance: GUIDANCE[code] ?? GUIDANCE_FALLBACK }
}

/**
 * 组装一次 mapping_adjust 调用的 CLI 参数。
 * 顺序按定案「先清除、后设置」；--target 收窄到该子规则（缺省全局生效
 * 会把行级意图放大成跨子规则操作）。
 * @param {{target: string, sets: {field: string, standard: string}[], clears: string[]}} call
 * @param {string} input - 输入产物路径
 * @param {object} [extra] - 追加参数（多子规则链式衔接时由调用方给 --output/--no-export）
 * @returns {string[]}
 */
function buildArgs(call, input, extra = []) {
  const args = ['--input', input, '--target', call.target]
  if (call.clears.length > 0) args.push('--clear', call.clears.join(','))
  for (const set of call.sets) args.push('--set', `${set.field}=${set.standard}`)
  return [...args, ...extra]
}

/**
 * 降级命令清单（#9）：把调用计划渲染成可直接复制执行的 CLI 命令。
 *
 * 与正常应用（createApplyService.apply 的链式衔接）同一编排，只换落点：
 * - 中间产物不用系统临时目录（手动执行方不该依赖我们的临时文件），
 *   落原产物旁 `链式_N_归属调整.json` 且 --no-export——可见、可清理、
 *   不会产出中间态的 Base64 导出冒充正式产物；
 * - 末次显式 --output 落技能缺省终名（链式手工跑时技能缺省会跟着输入
 *   名走、后缀叠加成 `_归属调整_归属调整`，显式钉死才与正常应用同形）；
 * - 路径与取值一律双引号包裹（含空格的路径在 shell 里不断裂）。
 * 纯编排翻译，不判定（ADR-0001）。
 * @param {{target: string, sets: {field: string, standard: string}[], clears: string[]}[]} calls
 * @param {string} inputPath - 原映射后产物路径
 * @param {string} [interpreter] - 解释器字面量（preflight 选中的；缺省 python）
 * @returns {string[]}
 */
export function renderFallbackCommands(calls, inputPath, interpreter = 'python') {
  const script = bundledSkillPath(ADJUST_SCRIPT)
  const quote = (value) => `"${value}"`
  const commands = []
  let input = inputPath
  for (let i = 0; i < calls.length; i++) {
    const call = calls[i]
    const isLast = i === calls.length - 1
    const output = isLast ? defaultAdjustedOutputPath(inputPath) : join(dirname(inputPath), `链式_${i + 1}${ADJUSTED_SUFFIX}`)
    const parts = [interpreter, quote(script), '--input', quote(input), '--target', quote(call.target)]
    if (call.clears.length > 0) parts.push('--clear', quote(call.clears.join(',')))
    for (const set of call.sets) parts.push('--set', quote(`${set.field}=${set.standard}`))
    parts.push('--output', quote(output))
    if (!isLast) parts.push('--no-export')
    commands.push(parts.join(' '))
    input = output
  }
  return commands
}

/**
 * 把一次被拒调用折成行级结果（单子规则与链式循环共用）。
 * @param {{code: number, payload: object|null, stderr: string}} run - 执行接缝的原始回包
 * @param {{target: string}} call - 被拒的调用计划
 * @param {object[]} ops - 整份草稿操作（行身份来源）
 */
function rejectOf(run, call, ops) {
  const rejection = run.payload?.status === 'error'
    ? run.payload
    : { code: 'internal', message: run.stderr || '脚本输出不可解析' }
  const batchOps = ops.filter((op) => op.subrule === call.target)
  const { rows, guidance } = mapRejection(rejection, batchOps)
  return { ok: false, code: rejection.code, message: rejection.message, rows, guidance }
}

/**
 * 造应用服务。依赖注入：draft 是 lib/draft.js 的草稿服务；runAdjust 是
 * lib/executor.js runSkillScript 同形的执行函数（测试注入假桩）；
 * preflight 是 lib/preflight.js createPreflight 的产物（可选——缺席时
 * 不做环境预判，行为与 #7/#8 相同）。
 *
 * @param {object} services
 * @param {{get: Function, discard: Function}} services.draft
 * @param {Function} services.runAdjust
 * @param {{check: Function}} [services.preflight] - #9 三级探测（缺解释器 → 零执行降级；缺依赖 → 照常执行）
 * @returns {{apply: Function}}
 */
export function createApplyService({ draft, runAdjust, preflight }) {
  const isRejection = (run) => run.code !== 0 || run.payload?.status !== 'success'

  /** #9 降级结果：变更集 + CLI 命令清单（零执行；草稿保留）。 */
  const degraded = (ops, calls, mapped, message, guidance, interpreter) => ({
    ok: false,
    code: 'executor-unavailable',
    message,
    rows: ops.map((op) => ({ subrule: op.subrule, field: op.field })),
    guidance,
    changeset: ops,
    commands: renderFallbackCommands(calls ?? [], mapped, interpreter),
  })

  return {
    /**
     * 应用一份草稿：展开 → 逐子规则执行 → 成功丢弃草稿回产物路径；
     * 被拒草稿原样保留、结果带行级标红与去处文案；执行器不可用降级为
     * 回传变更集与 CLI 命令（#9）。
     * @param {{mapped: string, candidates: string, kind: string}} basis
     * @returns {Promise<object>}
     *   成功 {ok:true, output, export, sets, clears}
     *   被拒 {ok:false, code, message, rows, guidance}（rows=标红行身份）
     *   降级 {ok:false, code:'executor-unavailable', message, rows, guidance, changeset, commands}
     */
    async apply(basis) {
      const normalized = normalizeBasis(basis)
      const ops = draft.get(normalized).ops
      if (ops.length === 0) {
        return { ok: false, code: 'draft-empty', message: '草稿没有可应用的操作', rows: [], guidance: '' }
      }
      const calls = planCalls(ops)
      // #9：环境预判（preflight 缺席时跳过——环境事实交给执行接缝的报错面）。
      // 缺解释器 → 零执行直接降级（探测结论带安装指引）；
      // 缺依赖 → 照常执行（apply 链路不需要 openpyxl，#9 探针实证）；
      // 探测结论同时给出执行解释器（候选表选中的那个）。
      const env = preflight === undefined ? null : await preflight.check()
      const interpreter = env !== null && env.status !== 'missing-interpreter' ? env.interpreter : undefined
      if (env !== null && env.status === 'missing-interpreter') {
        return degraded(ops, calls, normalized.mapped, '未找到可用的 Python 解释器（三级探测 L1 未通过），应用未执行', env.guidance, 'python')
      }
      // 临时目录（多子规则链式衔接用）；三条路径（成功/被拒/接缝抛错）统一
      // 在 finally 清理——正式产物从未依赖临时文件，旧产物不变。
      let tempDir = null
      try {
        // 单子规则（多数批次）：让技能自己给产物命名（不给 --output），一次调用完成。
        if (calls.length === 1) {
          const call = calls[0]
          const run = await runAdjust({ script: ADJUST_SCRIPT, args: buildArgs(call, normalized.mapped), interpreter })
          if (isRejection(run)) return rejectOf(run, call, ops)
          draft.discard(normalized)
          return {
            ok: true,
            output: run.payload.output,
            export: run.payload.export,
            sets: run.payload.sets ?? [],
            clears: run.payload.clears ?? [],
          }
        }

        // 多子规则：链式衔接——上一次的输出是下一次的输入（占用等守卫按
        // 累积后的状态评估）；中间产物走临时目录且不出 Base64 导出，末次
        // 显式 --output 按技能缺省命名落在原产物旁；任一步失败即止
        // （整体不写：正式产物从未被碰，finally 清掉中间产物）。
        const finalOutput = defaultAdjustedOutputPath(normalized.mapped)
        tempDir = mkdtempSync(join(tmpdir(), 'p2p-apply-'))
        let input = normalized.mapped
        const sets = []
        const clears = []
        let last = null
        for (let i = 0; i < calls.length; i++) {
          const isLast = i === calls.length - 1
          const extra = isLast
            ? ['--output', finalOutput]
            : ['--output', join(tempDir, `链式_${i + 1}${ADJUSTED_SUFFIX}`), '--no-export']
          const call = calls[i]
          const run = await runAdjust({ script: ADJUST_SCRIPT, args: buildArgs(call, input, extra), interpreter })
          if (isRejection(run)) return rejectOf(run, call, ops)
          input = run.payload.output
          sets.push(...(run.payload.sets ?? []))
          clears.push(...(run.payload.clears ?? []))
          last = run.payload
        }
        draft.discard(normalized)
        return { ok: true, output: last.output, export: last.export, sets, clears }
      } catch (error) {
        // 执行接缝抛错（启动失败/超时等；preflight 缺席时也可能是解释器
        // 缺失）：整体不写、草稿保留，全部行标红（说不出是谁的错，宁全标
        // 不漏标），并降级回传变更集与 CLI 命令（#9）——agent 或用户复制
        // 命令即可走命令行（技能独立可用）。
        return degraded(
          ops,
          calls,
          normalized.mapped,
          (error && error.message) || String(error),
          '脚本或解释器不可用：可复制下方命令改走命令行（技能独立可用），或排查宿主 Python 环境',
          interpreter ?? 'python',
        )
      } finally {
        if (tempDir !== null) {
          rmSync(tempDir, { recursive: true, force: true })
        }
      }
    },
  }
}

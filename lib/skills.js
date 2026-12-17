/**
 * parser2plugin —— 随包技能提供方（host 半）。
 *
 * 把包内 `skills/parser-skills/` 贡献进宿主的技能注册表：装完插件即可用技能，
 * 不需要第二样安装步骤。与 lib/index.js 同一姿态——不导入任何框架包
 * （`@deepseek-ai/dsh-skill` 等），注册表认的是纯数据形状：
 * { name, list(options), get(candidate) }。
 *
 * 唯一源是包内的 SKILL.md：name/description/调用策略每次发现都从它的 frontmatter
 * 现读，JS 里不复写一份（改文件即生效，不存在两处漂移）。
 *
 * rank 写死为 600：这正是官方 `BUNDLED_SKILL_RANK`（@deepseek-ai/dsh-skill），
 * 随包技能的惯例排位。平台的本地发现顺序是 project(100/200) < custom(300) <
 * user(400/500) < bundled(600)，rank 低者胜——所以任何本地技能目录都遮蔽随包
 * 版本，这是期望行为，不要调低 rank 去“修”它。
 *
 * frontmatter 布尔键（disable-model-invocation / user-invocable）与平台本地提供方
 * （dsh-skill-filesystem）同语义同值域：缺省双 true，非法值视为整个技能不可用，
 * 保证同一份 SKILL.md 在本地与随包两种发行方式下行为一致。
 */

import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

/** 提供方名：注册表要求候选项的 provider 字段与它逐字相等。 */
export const PROVIDER_NAME = 'parser2plugin'

/** 官方 BUNDLED_SKILL_RANK 的值（不 import 是为了零运行时依赖，见文件头）。 */
const BUNDLED_SKILL_RANK = 600

/** 技能名的合法文法（注册表 isSkillName 同款）。 */
const SKILL_NAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

/** 包内技能正文与基目录：相对本模块定位，装在哪就从哪出（link: 安装同样成立）。 */
const SKILL_FILE_URL = new URL('../skills/parser-skills/SKILL.md', import.meta.url)
const SKILL_FILE_PATH = fileURLToPath(SKILL_FILE_URL)

/**
 * 包内技能基目录（host 半共享锚点）：技能提供方的 resourceBase 与命令执行
 * 接缝（lib/executor.js 的脚本定位）都从这一处出——技能目录挪窝只改这里。
 */
export const SKILLS_DIR_PATH = fileURLToPath(new URL('../skills/parser-skills/', import.meta.url))

const RESOURCE_BASE = {
  kind: 'directory',
  path: SKILLS_DIR_PATH,
}

/**
 * 剥掉 YAML 标量值外层成对的引号（"..." 或 '...'）。本解析器不实现完整 YAML，
 * 但引号是最常见的写法，不剥会让 `"off"` 这类合法值被误判非法。
 */
function stripQuotes(value) {
  if (value.length >= 2) {
    const first = value[0]
    const last = value[value.length - 1]
    if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
      return value.slice(1, -1)
    }
  }
  return value
}

/**
 * 解析文件顶部的 YAML frontmatter。只认识顶层标量键；嵌套块（metadata 等）
 * 与不认识的行跳过。本技能的 frontmatter 是受控文件，这里不实现完整 YAML。
 * 正文按原始偏移切片、行尾原样保留（与平台本地提供方一致，不做行尾规范化）。
 * @param raw - SKILL.md 全文。
 * @returns 顶层键值表与去壳正文；没有 frontmatter 结构时 undefined。
 */
function parseFrontmatter(raw) {
  const firstLineEnd = raw.indexOf('\n')
  if (firstLineEnd === -1) return undefined
  if (raw.slice(0, firstLineEnd).trim() !== '---') return undefined
  let searchFrom = firstLineEnd + 1
  let bodyStart = -1
  while (searchFrom <= raw.length) {
    const lineEnd = raw.indexOf('\n', searchFrom)
    const line = lineEnd === -1 ? raw.slice(searchFrom) : raw.slice(searchFrom, lineEnd)
    if (line.trim() === '---') {
      bodyStart = lineEnd === -1 ? raw.length : lineEnd + 1
      break
    }
    if (lineEnd === -1) break
    searchFrom = lineEnd + 1
  }
  if (bodyStart === -1) return undefined
  const fields = new Map()
  for (const line of raw.slice(firstLineEnd + 1, bodyStart).split(/\r?\n/)) {
    if (line.trim() === '' || /^\s/.test(line)) continue
    const match = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line)
    if (match === null) continue
    fields.set(match[1], stripQuotes(match[2]))
  }
  return { fields, body: raw.slice(bodyStart) }
}

/**
 * frontmatter 布尔值，值域与平台 frontmatterBoolean 一致。
 * @returns true/false；键缺席 undefined；值非法 null。
 */
function booleanField(fields, key) {
  if (!fields.has(key)) return undefined
  switch ((fields.get(key) ?? '').trim().toLowerCase()) {
    case 'true': case 'yes': case 'on': case '1': return true
    case 'false': case 'no': case 'off': case '0': return false
    default: return null
  }
}

/**
 * 由 frontmatter 键算调用策略，语义与平台本地提供方一致：
 * disable-model-invocation 取反、user-invocable 直取，缺省双 true。
 * @returns 调用策略；任何键值非法时 undefined（整份技能按不可用处理）。
 */
function invocationFromFields(fields) {
  const disableModelInvocation = booleanField(fields, 'disable-model-invocation')
  const userInvocable = booleanField(fields, 'user-invocable')
  if (disableModelInvocation === null || userInvocable === null) return undefined
  return {
    modelInvocable: disableModelInvocation !== true,
    userInvocable: userInvocable !== false,
  }
}

/**
 * 把 SKILL.md 全文解析成技能事实：name/description/调用策略 + 去壳正文。
 * 这是本模块的公共纯函数 seam——同一份 raw 永远给同一份事实，注册表与测试都信它。
 * @param raw - SKILL.md 全文。
 * @returns {name, description, invocation, body}；frontmatter 不成技能时 undefined。
 */
export function parseSkillFrontmatter(raw) {
  const parsed = parseFrontmatter(raw)
  if (parsed === undefined) return undefined
  const name = (parsed.fields.get('name') ?? '').trim()
  const description = (parsed.fields.get('description') ?? '').trim()
  const invocation = invocationFromFields(parsed.fields)
  if (name === '' || !SKILL_NAME_PATTERN.test(name)) return undefined
  if (description === '') return undefined
  if (invocation === undefined) return undefined
  return { name, description, invocation, body: parsed.body }
}

/** 读包内 SKILL.md 并解析；读不到或不成技能时 undefined（警告走宿主日志）。 */
async function readSkill(warn) {
  let raw
  try {
    raw = await readFile(SKILL_FILE_URL, 'utf8')
  } catch (error) {
    warn(`随包技能读不到（${String(error)}），本次发现按无此技能处理`)
    return undefined
  }
  const skill = parseSkillFrontmatter(raw)
  if (skill === undefined) {
    warn('随包 SKILL.md 解析不出合法技能（frontmatter 缺 name/description，或调用键值非法），本次发现按无此技能处理')
  }
  return skill
}

/**
 * 候选项与完整定义共享的发行事实：两者都出自同一份 SKILL.md 与同一个包内
 * 位置，这七个字段结伴出现（唯一差别是候选项多 rank/locator、定义多 content）。
 * @param skill - 由 {@link parseSkillFrontmatter} 解析出的技能事实。
 * @returns 两形状共享的那半个对象。
 */
function sharedSkillFields(skill) {
  return {
    name: skill.name,
    description: skill.description,
    invocation: skill.invocation,
    source: 'bundled',
    provider: PROVIDER_NAME,
    resourceBase: RESOURCE_BASE,
    path: SKILL_FILE_PATH,
  }
}

/**
 * 造随包技能提供方。
 * @param ctx - 宿主 cordis 上下文（只用来打日志，可缺席）。
 * @returns 满足 SkillProvider 形状的对象，由注册表只读借用。
 */
export function bundledSkillProvider(ctx) {
  const warn = (message) => { ctx?.logger?.warn(`[parser2plugin] ${message}`) }
  return {
    name: PROVIDER_NAME,
    async list() {
      const skill = await readSkill(warn)
      if (skill === undefined) return []
      return [{
        ...sharedSkillFields(skill),
        rank: BUNDLED_SKILL_RANK,
        // locator 是给注册表原样传回的不透明把手；get 不信它，永远重读包内正本。
        locator: SKILL_FILE_PATH,
      }]
    },
    async get() {
      // 不信候选项带来的 locator，永远重读包内正本：注册表只把本提供方自己的
      // 候选项传回来，但单一读取路径让「发现时读到什么」与「加载时读到什么」
      // 永远出自同一份文件——注册表另有定义名与候选项名的一致性校验兜底。
      const skill = await readSkill(warn)
      if (skill === undefined) return undefined
      return {
        ...sharedSkillFields(skill),
        content: skill.body.trim(),
      }
    },
  }
}

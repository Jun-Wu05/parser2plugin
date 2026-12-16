/**
 * #4 的端到端 seam：随包技能提供方。
 *
 * 「装完插件即可用技能」的最小可验证形状，不需要真宿主：
 * 1. host 半在 `ctx.skills.registerProvider` 挂一个提供方（与工具注册同一个 apply）；
 * 2. 提供方把包内 `skills/parser-skills/` 的 SKILL.md 映射成候选项与完整定义，
 *    `resourceBase` 指到包内基目录——技能正文里的相对脚本路径据此解析；
 * 3. rank 用 BUNDLED_SKILL_RANK（600），任何本地目录（100–500）都赢过它，
 *    「本地可遮蔽随包」由平台 rank 顺序成立。
 *
 * 与 test/plugin.test.mjs 共用同一套假宿主姿态：零依赖 node --test。
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'

import * as host from '../lib/index.js'

/** 包内技能基目录与正文，测试里作为独立事实源对照。 */
const SKILL_FILE_URL = new URL('../skills/parser-skills/SKILL.md', import.meta.url)

/** 假宿主：收下工具注册与提供方注册（registerProvider 同步调工厂，镜像真注册表）。 */
function makeHostCtx() {
  const registered = []
  const providers = []
  const ctx = {
    tools: { register: (definition) => { registered.push(definition) } },
    skills: {
      registerProvider: (create) => {
        providers.push(create({}))
        return () => {}
      },
    },
  }
  return { registered, providers, ctx }
}

test('apply 在技能注册表挂恰好一个提供方，工具注册不受影响', () => {
  const { registered, providers, ctx } = makeHostCtx()
  host.apply(ctx)

  assert.equal(registered.length, 1, '工具照常注册')
  assert.equal(providers.length, 1, '恰好一个技能提供方')
  assert.equal(typeof providers[0].list, 'function')
  assert.equal(typeof providers[0].get, 'function')
})

test('技能服务缺失时大声失败，不静默跳过', () => {
  const toolsOnly = { tools: { register() {} } }
  assert.throws(() => host.apply(toolsOnly), /技能服务不在/)
})

// ---------------------------------------------------------------- list()

/** 拿 apply 注册出来的那个技能提供方。 */
async function provider() {
  const { providers, ctx } = makeHostCtx()
  host.apply(ctx)
  return providers[0]
}

test('list 回一个 parser-skills 候选项，名字与描述逐字来自包内 SKILL.md', async () => {
  const candidates = await (await provider()).list()
  assert.equal(candidates.length, 1, '恰好一个候选项')
  const candidate = candidates[0]

  // 独立提取：测试自己用正则从文件里抓 name/description，钉死「唯一源是文件」。
  const raw = await readFile(SKILL_FILE_URL, 'utf8')
  const nameLine = /^name:\s*(.+)$/m.exec(raw)
  const descriptionLine = /^description:\s*(.+)$/m.exec(raw)
  assert.ok(nameLine !== null && descriptionLine !== null, '测试自己都提不出来的话，说明文件形状变了')

  assert.equal(candidate.name, 'parser-skills')
  assert.match(candidate.name, /^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'kebab-case，注册表的合法名')
  assert.equal(candidate.description, descriptionLine[1].trim(), '描述必须来自 frontmatter，不许在 JS 里复写')
  assert.match(candidate.description, /解析规则技能集/)
  assert.match(candidate.description, /标准字段映射/)
})

test('候选项带随包惯例的 source/rank/provider 与 frontmatter 缺省的调用策略', async () => {
  const candidate = (await (await provider()).list())[0]

  assert.equal(candidate.source, 'bundled')
  assert.equal(candidate.provider, 'parser2plugin')
  assert.equal(candidate.rank, 600, 'BUNDLED_SKILL_RANK：本地目录（100–500）都赢过它')
  assert.deepEqual(candidate.invocation, { modelInvocable: true, userInvocable: true },
    'frontmatter 没有两个调用键时双缺省 true')
})

test('resourceBase 指到包内技能基目录，path 指到那份 SKILL.md 本尊', async () => {
  const candidate = (await (await provider()).list())[0]

  assert.equal(candidate.resourceBase.kind, 'directory')
  const baseStat = await stat(candidate.resourceBase.path)
  assert.ok(baseStat.isDirectory(), '基目录必须真实存在')

  const pathStat = await stat(candidate.path)
  assert.ok(pathStat.isFile(), 'path 必须是文件')
  assert.equal(await readFile(candidate.path, 'utf8'), await readFile(SKILL_FILE_URL, 'utf8'),
    'path 必须正中包内 SKILL.md')
})

// ------------------------------------------------------- resourceBase 落地

/** 断言相对 resourceBase 的路径存在且类型正确。 */
async function assertUnderBase(base, relative, kind) {
  let entry
  try {
    entry = await stat(join(base, relative))
  } catch {
    entry = undefined
  }
  assert.ok(entry !== undefined, `包内技能基目录下应有 ${relative}`)
  assert.ok(kind === 'dir' ? entry.isDirectory() : entry.isFile(), `${relative} 应是${kind === 'dir' ? '目录' : '文件'}`)
}

test('resourceBase 底下是真的技能包：五子模块 + 共享底座 + 领域资产 + 只读脚本', async () => {
  const candidate = (await (await provider()).list())[0]
  const base = candidate.resourceBase.path

  await assertUnderBase(base, 'SKILL.md', 'file')
  await assertUnderBase(base, '_shared/standard_catalog.py', 'file')
  await assertUnderBase(base, 'assets/标准字段.txt', 'file')
  for (const moduleName of ['field-adjust', 'log-classification', 'field-mapping', 'enum-mapping', 'threat-type']) {
    await assertUnderBase(base, `${moduleName}/guide.md`, 'file')
    await assertUnderBase(base, `${moduleName}/scripts`, 'dir')
  }
  // 真机验收（票 #4 第 4 条）要跑的只读脚本：读配置算候选，产物走临时目录，不碰输入。
  await assertUnderBase(base, 'field-mapping/scripts/mapping_candidates.py', 'file')
})

// ------------------------------------------------- frontmatter 解析纯函数

import { parseSkillFrontmatter } from '../lib/skills.js'

/** 造一份最小合法 SKILL.md，extra 插在 description 之后。 */
function skillRaw(extra = '', body = '# 正文\n') {
  return `---\nname: parser-skills\ndescription: 测试技能：带冒号的描述\nlicense: MIT\n${extra}metadata:\n  version: "0.1.0"\n---\n\n${body}`
}

test('frontmatter 解析：缺省双 true，嵌套块与未知键跳过，正文原样', () => {
  const parsed = parseSkillFrontmatter(skillRaw())
  assert.deepEqual(parsed, {
    name: 'parser-skills',
    description: '测试技能：带冒号的描述',
    invocation: { modelInvocable: true, userInvocable: true },
    body: '\n# 正文\n',
  })
})

test('调用键与平台本地提供方同语义：取反 / 直取 / 字符串与数字值域 / 引号剥壳', () => {
  assert.deepEqual(
    parseSkillFrontmatter(skillRaw('disable-model-invocation: true\n')).invocation,
    { modelInvocable: false, userInvocable: true },
  )
  assert.deepEqual(
    parseSkillFrontmatter(skillRaw('user-invocable: "off"\n')).invocation,
    { modelInvocable: true, userInvocable: false },
    '带引号的值按 YAML 语义剥壳后再认',
  )
  assert.deepEqual(
    parseSkillFrontmatter(skillRaw('disable-model-invocation: 1\nuser-invocable: no\n')).invocation,
    { modelInvocable: false, userInvocable: false },
  )
})

test('调用键值非法、缺 name/description、没有 frontmatter：整份技能按不可用处理', () => {
  assert.equal(parseSkillFrontmatter(skillRaw('disable-model-invocation: maybe\n')), undefined)
  assert.equal(parseSkillFrontmatter('---\ndescription: 没名字\n---\n\n# 正文\n'), undefined)
  assert.equal(parseSkillFrontmatter('---\nname: parser-skills\ndescription:\n---\n\n# 正文\n'), undefined)
  assert.equal(parseSkillFrontmatter('# 根本没有 frontmatter\n'), undefined)
  assert.equal(parseSkillFrontmatter('---\nname: 不合法的名字\ndescription: x\n---\n'), undefined, '非 kebab-case 名字不注册')
})

// ---------------------------------------------------------------- get()

test('get 回完整定义：正文是去 frontmatter 的 SKILL.md 本体，资源基与候选项一致', async () => {
  const p = await provider()
  const [candidate] = await p.list()
  const definition = await p.get(candidate)
  assert.ok(definition !== undefined, '正本在，get 不许回 undefined')

  // 与候选项同源同值——注册表会校验定义名与候选项名一致，这里先钉死。
  assert.equal(definition.name, candidate.name)
  assert.equal(definition.description, candidate.description)
  assert.deepEqual(definition.invocation, candidate.invocation)
  assert.equal(definition.source, 'bundled')
  assert.equal(definition.provider, 'parser2plugin')
  assert.deepEqual(definition.resourceBase, candidate.resourceBase)
  assert.equal(definition.path, candidate.path)

  // 正文：独立推导——从第一个标题起、掐头去尾，正是 frontmatter 之后的本体。
  const raw = await readFile(SKILL_FILE_URL, 'utf8')
  const heading = raw.indexOf('# 解析规则技能集')
  assert.ok(heading > 0, '测试自己都找不到标题的话，说明文件形状变了')
  assert.equal(definition.content, raw.slice(heading).trim())
  assert.ok(!definition.content.startsWith('---'), 'frontmatter 不许漏进正文')
  assert.match(definition.content, /子模块路由/)
  assert.match(definition.content, /field-mapping\/guide\.md/, '相对路径写在正文里，由 resourceBase 负责解析')
})

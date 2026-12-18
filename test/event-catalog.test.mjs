/**
 * #10 事件标注：事件目录读取器（host 半）的 seam 测试。
 *
 * 事实源（票 #1 规格增补）：22 个分类名与级别联动关系由技能侧单一事实源
 * `_shared/event_binding.py` 提供，插件只读取与呈现，不复制这张绑定表。
 * 本模块的公共契约：
 *   parseEventCatalog(raw) → { threat: string[], nonThreat: string[],
 *                            levelOf(name) → '提醒'|'信息'|undefined }
 *   loadEventCatalog()     → 同上（读随包 event_binding.py）
 * 钉死姿势沿用排除索引先例（test/mapping-review.test.mjs）：两侧源码正则
 * 提取成员逐字比对，技能侧演进先红。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

import { parseEventCatalog, loadEventCatalog, EVENT_BINDING_ASSET } from '../lib/event-catalog.js'

const ANCHOR = await loadEventCatalog()

test('目录读出 22 个分类名：威胁组 6 + 非威胁组 16，组内顺序与技能一致', () => {
  assert.equal(ANCHOR.threat.length, 6)
  assert.equal(ANCHOR.nonThreat.length, 16)
  assert.equal(new Set([...ANCHOR.threat, ...ANCHOR.nonThreat]).size, 22)
  // 锚点（与技能 event_binding.py 逐字核实）
  assert.deepEqual(ANCHOR.threat, ['网络攻击', '病毒检测', '邮件告警', '终端告警', '蜜罐告警', '其他告警'])
  assert.equal(ANCHOR.nonThreat[0], '登录事件')
  assert.equal(ANCHOR.nonThreat[15], '其他日志')
})

test('级别联动查表：威胁组一律提醒、非威胁组一律信息、名单外 undefined', () => {
  assert.equal(ANCHOR.levelOf('网络攻击'), '提醒')
  assert.equal(ANCHOR.levelOf('其他告警'), '提醒')
  assert.equal(ANCHOR.levelOf('登录事件'), '信息')
  assert.equal(ANCHOR.levelOf('其他日志'), '信息')
  assert.equal(ANCHOR.levelOf('可疑登录'), undefined)
  assert.equal(ANCHOR.levelOf(''), undefined)
})

test('目录与技能单一事实源一致：两侧源码正则提取成员逐字比对（技能演进先红）', async () => {
  const python = await readFile(EVENT_BINDING_ASSET, 'utf8')
  const extract = (label) => {
    const match = new RegExp(`${label}[^=]*=\\s*\\(([^)]*)\\)`, 's').exec(python)
    assert.ok(match, `技能侧应提取到 ${label}（提取失败说明源码形状变了）`)
    return [...match[1].matchAll(/"([^"]+)"/g)].map((item) => item[1])
  }
  assert.deepEqual(ANCHOR.threat, extract('THREAT_EVENT_NAMES'), '威胁组名单必须与技能 THREAT_EVENT_NAMES 逐字一致')
  assert.deepEqual(ANCHOR.nonThreat, extract('NON_THREAT_EVENT_NAMES'), '非威胁组名单必须与技能 NON_THREAT_EVENT_NAMES 逐字一致')
  const threatLevel = /THREAT_EVENT_LEVEL\s*=\s*"([^"]+)"/.exec(python)
  const nonThreatLevel = /NON_THREAT_EVENT_LEVEL\s*=\s*"([^"]+)"/.exec(python)
  assert.ok(threatLevel && nonThreatLevel, '技能侧应提取到两个级别常量')
  assert.equal(ANCHOR.levelOf(ANCHOR.threat[0]), threatLevel[1])
  assert.equal(ANCHOR.levelOf(ANCHOR.nonThreat[0]), nonThreatLevel[1])
})

test('parseEventCatalog：畸形输入大声失败，不猜不编', () => {
  assert.throws(() => parseEventCatalog(''), /THREAT_EVENT_NAMES/)
  // 提取得到但缺级别常量：形状不符，同样大声失败
  assert.throws(() => parseEventCatalog('THREAT_EVENT_NAMES = ("a",)\nNON_THREAT_EVENT_NAMES: tuple = ("b",)'), /级别常量|THREAT_EVENT_LEVEL/)
  // 空组员（提取不到字符串）同样视为形状不符
  assert.throws(() => parseEventCatalog('THREAT_EVENT_NAMES = (\n)\nNON_THREAT_EVENT_NAMES = ("b",)'), /威胁组名单应非空/)
})

test('资产路径落在随包技能目录（与 skills.js 的锚点同源）', () => {
  assert.ok(String(fileURLToPath(EVENT_BINDING_ASSET)).includes('parser-skills'))
})

test('形状钉死：client 半与 host 表模型不复制 22 名单与级别常量（字面量出现即红）', async () => {
  const { readFile: read } = await import('node:fs/promises')
  for (const file of ['lib/client.js', 'lib/mapping-review.js', 'lib/apply.js', 'lib/index.js']) {
    const source = await read(new URL(`../${file}`, import.meta.url), 'utf8')
    // 全量遍历技能名单（锚点随技能演进自动更新），加两个级别常量——
    // 名单与级别联动是绑定表的全部成员，一个都不许复制（唯一合法出口是
    // lib/event-catalog.js——它读技能源文件，不算复制）
    for (const literal of [...ANCHOR.threat, ...ANCHOR.nonThreat, ANCHOR.threatLevel, ANCHOR.nonThreatLevel]) {
      assert.ok(
        !source.includes(`'${literal}'`) && !source.includes(`"${literal}"`),
        `${file} 出现绑定表字面量 ${literal}——必须读技能单一事实源（lib/event-catalog.js），不许复制`,
      )
    }
  }
})

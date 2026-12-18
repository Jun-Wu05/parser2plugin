/**
 * #6 切片 1：草稿服务（lib/draft.js）的公开面。
 *
 * seam（票 #6 定案评论）：草稿 = 带幂等键的操作集 + 单调递增版本号 + 依据的
 * 正式产物引用（basis）。纯内存 Map，零文件写入（草稿 ≠ 产物）；服务保持哑——
 * 不做占用判断（#8）、不做基线对比、不落盘。
 *
 * 幂等语义（与用户确认）：
 * - 同 key 同 payload 重发 → 同版本（不 bump）；
 * - 同 key 不同 payload → 替换 + 版本 +1；
 * - discard 清空归零（下次 edit 从 v1 重新开始）。
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'

import { createDraftService } from '../lib/draft.js'

/** 两个测试基准：不同产物 = 不同草稿，互不串。 */
const BASIS_A = { mapped: 'D:\\tmp\\产物A_映射后.json', candidates: 'D:\\tmp\\产物A_候选.json', kind: 'subrules' }
const BASIS_B = { mapped: 'D:\\tmp\\产物B_映射后.json', candidates: 'D:\\tmp\\产物B_候选.json', kind: 'subrules' }

/** 改判操作（set）与清除操作（clear）的最小形状。 */
function setOp(subrule, field, standard, alias) {
  return { subrule, field, action: 'set', standard, alias }
}
function clearOp(subrule, field) {
  return { subrule, field, action: 'clear' }
}

test('edit 首次改判：计入草稿，版本 v1，操作原样入列', () => {
  const service = createDraftService()
  const result = service.edit(BASIS_A, setOp('主机登录_kv_子规则', 'src_ip', '源地址', 'src_address'))
  assert.equal(result.version, 1)
  assert.deepEqual(result.ops, [
    { subrule: '主机登录_kv_子规则', field: 'src_ip', action: 'set', standard: '源地址', alias: 'src_address' },
  ])
})

test('幂等：同 key 同 payload 重发 → 同版本不 bump（网络重放安全）', () => {
  const service = createDraftService()
  const op = setOp('主机登录_kv_子规则', 'src_ip', '源地址', 'src_address')
  const first = service.edit(BASIS_A, op)
  const again = service.edit(BASIS_A, setOp('主机登录_kv_子规则', 'src_ip', '源地址', 'src_address'))
  assert.equal(again.version, first.version)
  assert.equal(again.ops.length, 1)
})

test('同 key 不同 payload：替换该操作 + 版本 +1（改判又反悔 = 覆盖不是叠加）', () => {
  const service = createDraftService()
  service.edit(BASIS_A, setOp('r1', 'src_ip', '源地址', 'src_address'))
  const changed = service.edit(BASIS_A, setOp('r1', 'src_ip', '用户ID', 'user_id'))
  assert.equal(changed.version, 2)
  assert.deepEqual(changed.ops, [
    { subrule: 'r1', field: 'src_ip', action: 'set', standard: '用户ID', alias: 'user_id' },
  ])
})

test('改判改回清除：set → clear 也是同 key 替换（草稿里只留最后一个意图）', () => {
  const service = createDraftService()
  service.edit(BASIS_A, setOp('r1', 'src_ip', '源地址', 'src_address'))
  const result = service.edit(BASIS_A, clearOp('r1', 'src_ip'))
  assert.equal(result.version, 2)
  assert.deepEqual(result.ops, [{ subrule: 'r1', field: 'src_ip', action: 'clear' }])
})

test('多行独立累加：不同 (子规则, 字段) 各占一席，ops 按首次插入保序', () => {
  const service = createDraftService()
  service.edit(BASIS_A, setOp('r1', 'src_ip', '源地址', 'src_address'))
  service.edit(BASIS_A, clearOp('r2', 'dst_ip'))
  const result = service.edit(BASIS_A, setOp('r1', 'user', '用户ID', 'user_id'))
  assert.equal(result.version, 3)
  assert.deepEqual(result.ops.map((op) => op.field), ['src_ip', 'dst_ip', 'user'])
})

test('get：未知基准返回 v0 空草稿（不是 null 不是异常）', () => {
  const service = createDraftService()
  assert.deepEqual(service.get(BASIS_A), { version: 0, ops: [] })
})

test('get：重新读取得到同一版本（跨刷新恢复的行为契约）', () => {
  const service = createDraftService()
  const after = service.edit(BASIS_A, setOp('r1', 'src_ip', '源地址', 'src_address'))
  assert.deepEqual(service.get(BASIS_A), after)
})

test('discard：清空归零，不产生任何正式产物（无文件写入面），重编从 v1', () => {
  const service = createDraftService()
  service.edit(BASIS_A, setOp('r1', 'src_ip', '源地址', 'src_address'))
  const result = service.discard(BASIS_A)
  assert.deepEqual(result, { version: 0, ops: [] })
  assert.deepEqual(service.get(BASIS_A), { version: 0, ops: [] })
  const reEdit = service.edit(BASIS_A, clearOp('r1', 'src_ip'))
  assert.equal(reEdit.version, 1)
})

test('基准隔离：不同 mapped 路径的草稿互不串', () => {
  const service = createDraftService()
  service.edit(BASIS_A, setOp('r1', 'src_ip', '源地址', 'src_address'))
  const b = service.edit(BASIS_B, clearOp('r1', 'src_ip'))
  assert.equal(b.version, 1)
  assert.equal(service.get(BASIS_A).ops.length, 1)
  assert.equal(service.get(BASIS_B).ops.length, 1)
  service.discard(BASIS_A)
  assert.equal(service.get(BASIS_B).ops.length, 1)
})

test('坏形状大声失败：未知 action / set 缺标准字段 / 缺行身份 / 坏基准', () => {
  const service = createDraftService()
  assert.throws(() => service.edit(BASIS_A, { subrule: 'r1', field: 'f', action: '别的' }), /action/)
  assert.throws(() => service.edit(BASIS_A, { subrule: 'r1', field: 'f', action: 'set', alias: 'a' }), /standard/)
  assert.throws(() => service.edit(BASIS_A, { subrule: '', field: 'f', action: 'clear' }), /subrule/)
  assert.throws(() => service.edit(BASIS_A, { subrule: 'r1', field: '', action: 'clear' }), /field/)
  assert.throws(() => service.edit({ mapped: '', candidates: 'c', kind: 'subrules' }, clearOp('r1', 'f')), /mapped/)
  assert.throws(() => service.edit(null, clearOp('r1', 'f')), /basis/)
})

// ------------------------------------------------------------ #10 事件操作

/** 事件标注操作（setEvent）的最小形状：键 = 子规则（一条子规则一个事件名称）。 */
function setEventOp(subrule, eventName, prevEventName) {
  return { subrule, field: '事件名称', action: 'setEvent', eventName, prevEventName }
}

test('#10 setEvent 首次计入：键=子规则，事件操作与字段操作同草稿共存', () => {
  const service = createDraftService()
  service.edit(BASIS_A, setOp('r1', 'src_ip', '源地址', 'src_address'))
  const result = service.edit(BASIS_A, setEventOp('告警_json_子规则', '终端告警', '可疑登录'))
  assert.equal(result.version, 2)
  assert.deepEqual(result.ops, [
    { subrule: 'r1', field: 'src_ip', action: 'set', standard: '源地址', alias: 'src_address' },
    { subrule: '告警_json_子规则', field: '事件名称', action: 'setEvent', eventName: '终端告警', prevEventName: '可疑登录' },
  ])
})

test('#10 setEvent 幂等与替换：同子规则同事件名不 bump，换事件名替换 +1', () => {
  const service = createDraftService()
  const first = service.edit(BASIS_A, setEventOp('r1', '终端告警', ''))
  const again = service.edit(BASIS_A, setEventOp('r1', '终端告警', ''))
  assert.equal(again.version, first.version)
  const changed = service.edit(BASIS_A, setEventOp('r1', '病毒检测', ''))
  assert.equal(changed.version, first.version + 1)
  assert.equal(changed.ops.filter((op) => op.action === 'setEvent').length, 1)
  assert.equal(changed.ops.find((op) => op.action === 'setEvent').eventName, '病毒检测')
})

test('#10 setEvent 与字段操作不互踩：同子规则下 field=事件名称 的事件键独立于字段键', () => {
  const service = createDraftService()
  service.edit(BASIS_A, setEventOp('r1', '终端告警', ''))
  // 字段操作（set/clear）不会顶掉事件操作：键空间由 (action 族, 子规则, 字段) 构成
  const result = service.edit(BASIS_A, clearOp('r1', 'src_ip'))
  assert.equal(result.ops.length, 2)
  assert.ok(result.ops.some((op) => op.action === 'setEvent'))
  assert.ok(result.ops.some((op) => op.action === 'clear'))
})

test('#10 setEvent 坏形状大声失败：缺事件名 / 缺子规则', () => {
  const service = createDraftService()
  assert.throws(() => service.edit(BASIS_A, { subrule: 'r1', action: 'setEvent', eventName: '终端告警' }), /field/)
  assert.throws(() => service.edit(BASIS_A, { subrule: '', field: '事件名称', action: 'setEvent', eventName: '终端告警' }), /subrule/)
  assert.throws(() => service.edit(BASIS_A, { subrule: 'r1', field: '事件名称', action: 'setEvent' }), /eventName/)
})

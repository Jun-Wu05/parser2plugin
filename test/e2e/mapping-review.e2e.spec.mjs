/**
 * #11 端到端 seam 切片 1：调用工具 → 摘要卡片出现 → 点展开 → 宽面板出现。
 *
 * 验收对应：规格 #1 的「摘要行可展开」（8 条之一）——不经任何 stub store，
 * 走真实链路：会话事件 → chat 投影 → keyed toolview 分发 → MappingReviewPanel
 * 渲染；点「展开表格」→ openTable → dock 宽面板（真实 conversation.composer.dock
 * 声明）渲染 ReviewTableBody。
 */
import { beforeEach, afterEach, expect, test, vi } from 'vitest'
import { cleanup } from '@testing-library/react'
import { createBench } from './bench.mjs'

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

const benches = []
beforeEach(() => {
  localStorage.clear()
  vi.stubGlobal('ResizeObserver', ResizeObserverStub)
})
afterEach(async () => {
  for (const b of benches.splice(0)) {
    b.fixture.cleanup()
    await b.runtime.dispose()
  }
  cleanup()
  vi.unstubAllGlobals()
})

async function bench() {
  const b = await createBench()
  benches.push(b)
  return b
}

test('工具结果渲染出摘要卡片：标题、前 5 行映射与未匹配数', async () => {
  const b = await bench()
  const text = b.view.container.textContent ?? ''
  // 摘要行（模型可见文本原样进卡片）：标题 + 映射前 5 行 + 计数
  expect(text).toContain('标准字段映射表')
  expect(text).toContain('src_ip→源地址')
  expect(text).toContain('未匹配 2')
})

test('点「展开表格」把表模型交给宽面板：五列表头与行身份可见', async () => {
  const b = await bench()
  b.view.getByText('展开表格').click()
  await b.runtime.flush()

  const text = b.view.container.textContent ?? ''
  // 宽面板五列表头
  for (const head of ['原始字段', '数据样例', '当前标准字段', '匹配依据', '状态']) {
    expect(text).toContain(head)
  }
  // 行身份与子规则页签
  expect(text).toContain('src_ip')
  expect(text).toContain('主机登录_kv_子规则')
})

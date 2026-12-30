/**
 * #11 端到端 seam：调用工具 → 摘要卡片 → 宽面板（真实 slot 机制）。
 *
 * 切片 1：摘要行可展开（会话事件 → chat 投影 → keyed toolview → dock 宽面板）。
 * 切片 2：搜索 / 状态筛选 / 子规则页签 / 分页（真实 DOM 交互）。
 * 不经任何 stub store——面板上的可见文本与可见行就是断言面。
 */
import { beforeEach, afterEach, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, render } from '@testing-library/react'
import React from 'react'
import { readFileSync, readdirSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { createBench, makeBigTempFixture } from './bench.mjs'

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

async function bench(options) {
  // 兼容两种入参：fixture 对象（.dir/.args）或完整选项（{fixture?, live?}）
  const normalized = options !== undefined && (options.dir !== undefined || options.args !== undefined)
    ? { fixture: options }
    : (options ?? {})
  const b = await createBench(normalized)
  benches.push(b)
  return b
}

/** 打开宽面板（点摘要卡片的展开按钮），返回测试台。 */
async function openedPanel(fixture) {
  const b = await bench(fixture)
  b.view.getByText('展开表格').click()
  await b.runtime.flush()
  return b
}

/** 当前可见行（tr[data-field]）的原始字段名列表。 */
function visibleFields(view) {
  return [...view.container.querySelectorAll('tr[data-field]')].map((tr) => tr.dataset.field)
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
  const b = await openedPanel()

  // #12 模态壳：置顶对话框（遮罩 + role=dialog），表体在模态内
  expect(b.view.container.querySelector('.p2p-modal-backdrop')).toBeTruthy()
  expect(b.view.container.querySelector('[role="dialog"][aria-label="标准字段映射表"]')).toBeTruthy()

  const text = b.view.container.textContent ?? ''
  // 宽面板五列表头
  for (const head of ['原始字段', '数据样例', '当前标准字段', '匹配依据', '状态']) {
    expect(text).toContain(head)
  }
  // 行身份与子规则页签
  expect(text).toContain('src_ip')
  expect(text).toContain('主机登录_kv_子规则')
  // 覆盖警告在字段页签同样在场（故事 22：重跑覆盖的手动改动不止补判）
  expect(text).toContain('⚠️ 重新执行字段映射')
  expect(text).toContain('覆盖这里的草稿改动（含补判）')
})

test('#12 模态开合：Esc 关闭、重开草稿版本与已改计数不变（跨刷新恢复不回归）', async () => {
  const b = await openedPanel()
  // 做一处草稿改动：清除 result_code
  b.view.container.querySelector('tr[data-field="result_code"]')
    .querySelector('button[title="清除归属映射（值映射保留）"]').click()
  await b.runtime.flush()
  expect(b.view.container.textContent).toContain('草稿 v1')

  // 行内编辑态未打开 → Esc 直接关模态
  fireEvent.keyDown(document, { key: 'Escape' })
  await b.runtime.flush()
  expect(b.view.container.querySelector('.p2p-modal-backdrop')).toBeNull()
  // 草稿在 host 服务保留——重开展开拿回同一版本
  b.view.getByText('展开表格').click()
  await b.runtime.flush()
  expect(b.view.container.querySelector('.p2p-modal-backdrop')).toBeTruthy()
  const text = b.view.container.textContent ?? ''
  expect(text).toContain('草稿 v1')
  expect(text).toContain('已改 1 项（未生成正式产物）')

  // 渐进关闭：行内编辑打开时，Esc 先关编辑行（stopPropagation 不级联）、模态留驻
  b.view.container.querySelector('tr[data-field="user_agent"]')
    .querySelector('button[title="改判为其他标准字段"]').click()
  await b.runtime.flush()
  const editInput = b.view.container.querySelector('input[data-edit-field="user_agent"]')
  expect(editInput).toBeTruthy()
  fireEvent.keyDown(editInput, { key: 'Escape' })
  await b.runtime.flush()
  expect(b.view.container.querySelector('.p2p-modal-backdrop')).toBeTruthy()
  expect(b.view.container.querySelector('input[data-edit-field="user_agent"]')).toBeNull()
  // 再按 Esc（document 层）才关模态
  fireEvent.keyDown(document, { key: 'Escape' })
  await b.runtime.flush()
  expect(b.view.container.querySelector('.p2p-modal-backdrop')).toBeNull()
})

// ------------------------------------------------------------ 切片 2：查询

test('搜索框输入过滤行（字段名子串命中），空结果给空态提示', async () => {
  const b = await openedPanel()
  const search = b.view.container.querySelector('input[type="search"]')
  expect(search, '搜索框应在宽面板里').toBeTruthy()

  // 原始 fixture 的可见行
  expect(visibleFields(b.view)).toContain('src_ip')

  // 输入 user：命中 user / user_agent（两行）
  fireEvent.change(search, { target: { value: 'user' } })
  await b.runtime.flush()
  expect(visibleFields(b.view)).toEqual(['user', 'user_agent'])

  // 输入不存在的词：空态提示、无行
  fireEvent.change(search, { target: { value: '不存在的字段' } })
  await b.runtime.flush()
  expect(visibleFields(b.view)).toEqual([])
  expect(b.view.container.textContent).toContain('没有符合条件的字段')
})

test('状态筛选：只看未匹配行；子规则页签切换到另一张表', async () => {
  const b = await openedPanel()

  // 状态筛选 → 未匹配：只剩 user_agent / alert_name（fixture 的两条未匹配行）
  const statusSelect = b.view.container.querySelector('select[aria-label="状态筛选"]')
  expect(statusSelect, '状态筛选下拉应在').toBeTruthy()
  fireEvent.change(statusSelect, { target: { value: 'unmatched' } })
  await b.runtime.flush()
  expect(visibleFields(b.view)).toEqual(['user_agent', 'alert_name'])

  // 子规则页签：切到 告警_json_子规则（页签名带行数后缀）
  b.view.getByRole('tab', { name: /告警_json_子规则/ }).click()
  await b.runtime.flush()
  expect(visibleFields(b.view)).toEqual(['alert_name'])
})

test('分页：45 字段分 3 页，翻页与页码夹取', async () => {
  const b = await openedPanel(makeBigTempFixture())

  // 45 行 → 3 页，第一页 20 行（f01 起头）
  expect(b.view.container.textContent).toContain('共 45 个字段 · 第 1 / 3 页')
  expect(visibleFields(b.view)[0]).toBe('f01')
  expect(visibleFields(b.view)).toHaveLength(20)

  // 下一页 → 第 2 页（f21-f40）
  b.view.getByText('下一页').click()
  await b.runtime.flush()
  expect(b.view.container.textContent).toContain('第 2 / 3 页')
  expect(visibleFields(b.view)[0]).toBe('f21')
  expect(visibleFields(b.view)).toHaveLength(20)

  // 上一页回第 1 页；搜索收窄后页码夹回 1
  b.view.getByText('上一页').click()
  await b.runtime.flush()
  expect(visibleFields(b.view)[0]).toBe('f01')
  const search = b.view.container.querySelector('input[type="search"]')
  fireEvent.change(search, { target: { value: 'f45' } })
  await b.runtime.flush()
  expect(visibleFields(b.view)).toEqual(['f45'])
  expect(b.view.container.textContent).toContain('第 1 / 1 页')
})

// ------------------------------------------------------------ 切片 3：改判即草稿

test('改判：下拉检索中英文互通，选中落草稿（版本号 + 已改计数）；重开面板同一版本（跨刷新恢复）', async () => {
  const b = await openedPanel()

  // 打开 user_agent 行（未匹配行）的编辑框
  const row = b.view.container.querySelector('tr[data-field="user_agent"]')
  row.querySelector('button[title="改判为其他标准字段"]').click()
  await b.runtime.flush()
  expect(b.view.container.querySelector('input[data-edit-field="user_agent"]')).toBeTruthy()

  // 中文检索：'地址' 命中源地址/目的地址一族（system 或 fieldName 含查询词）
  const editInput = () => b.view.container.querySelector('input[data-edit-field="user_agent"]')
  fireEvent.change(editInput(), { target: { value: '地址' } })
  await b.runtime.flush()
  const optionTitles = () =>
    [...b.view.container.querySelectorAll('button.p2p-editopt')].map((btn) => btn.title)
  expect(optionTitles().length).toBeGreaterThan(0)
  for (const title of optionTitles()) expect(title).toContain('地址')

  // 英文检索：'src_address' 同样命中源地址（中英文名互通）
  fireEvent.change(editInput(), { target: { value: 'src_address' } })
  await b.runtime.flush()
  expect(optionTitles().some((t) => t.startsWith('源地址'))).toBe(true)

  // 选中一个未被占用的目标（源地址/目的地址已被 src_ip/dst_ip 占用——
  // 那条走切片 4 的替换确认）→ 草稿落 set 操作：版本号 0→1，已改 1 项
  fireEvent.change(editInput(), { target: { value: '' } })
  await b.runtime.flush()
  const unoccupied = [...b.view.container.querySelectorAll('button.p2p-editopt')]
    .find((btn) => btn.querySelector('.p2p-occ') === null)
  expect(unoccupied, '目录前 30 项里应有未被占用的目标').toBeTruthy()
  unoccupied.click()
  await b.runtime.flush()
  const text = b.view.container.textContent ?? ''
  expect(text).toContain('草稿 v1')
  expect(text).toContain('已改 1 项（未生成正式产物）')
  // 行上出现草稿标记（生效值 ≠ 模型原值）
  const dirtyRow = b.view.container.querySelector('tr[data-field="user_agent"]')
  expect(dirtyRow.className).toContain('p2p-row-dirty')

  // 跨刷新恢复：收起再展开（重新 draft.get），同一版本号、同一已改计数
  b.view.getByText('收起').click()
  await b.runtime.flush()
  b.view.getByText('展开表格').click()
  await b.runtime.flush()
  const text2 = b.view.container.textContent ?? ''
  expect(text2).toContain('草稿 v1')
  expect(text2).toContain('已改 1 项（未生成正式产物）')
})

// ------------------------------------------------------------ 切片 4：占用走两步替换

/** 把 user_agent 行改判到「源地址」（被 src_ip 占用），停在替换确认卡。 */
async function pendingReplaceOnOccupiedTarget() {
  const b = await openedPanel()
  const row = b.view.container.querySelector('tr[data-field="user_agent"]')
  row.querySelector('button[title="改判为其他标准字段"]').click()
  await b.runtime.flush()
  const editInput = () => b.view.container.querySelector('input[data-edit-field="user_agent"]')
  fireEvent.change(editInput(), { target: { value: 'src_address' } })
  await b.runtime.flush()
  const occupied = [...b.view.container.querySelectorAll('button.p2p-editopt')]
    .find((btn) => btn.title.startsWith('源地址'))
  expect(occupied.querySelector('.p2p-occ'), '源地址应带「已被占用」徽标').toBeTruthy()
  occupied.click()
  await b.runtime.flush()
  return b
}

test('占用目标带徽标；选中弹替换确认卡，点名占用者与后果；取消则草稿不变', async () => {
  const b = await pendingReplaceOnOccupiedTarget()

  // 全局面板层（shell.overlay）出确认卡：写清「谁的归属会变成未映射」
  const confirmText = b.view.container.textContent ?? ''
  expect(confirmText).toContain('替换确认：「源地址」已被占用')
  expect(confirmText).toContain('src_ip')
  expect(confirmText).toContain('确认替换')
  // 草稿未被改动（v0 空）
  expect(confirmText).toContain('草稿 v0')
  expect(confirmText).toContain('已改 0 项')

  // 取消：草稿不变、确认卡消失
  b.view.getByText('取消（草稿不变）').click()
  await b.runtime.flush()
  const afterCancel = b.view.container.textContent ?? ''
  expect(afterCancel).not.toContain('替换确认')
  expect(afterCancel).toContain('草稿 v0')
  expect(afterCancel).toContain('已改 0 项')
})

test('确认替换：草稿落成两步（先清占用者、再设新目标），已改 2 项', async () => {
  const b = await pendingReplaceOnOccupiedTarget()

  b.view.getByText('确认替换').click()
  await b.runtime.flush()

  const text = b.view.container.textContent ?? ''
  expect(text).not.toContain('替换确认')
  // 两条操作经两次 draft.edit 落草稿：版本 v0→v2
  expect(text).toContain('草稿 v2')
  // clear(占用者 src_ip) + set(user_agent) 两条生效改动
  expect(text).toContain('已改 2 项（未生成正式产物）')
  // 两个行都带草稿标记；占用者行可见结果 = 未匹配（clear 真的清的是占用者）
  expect(b.view.container.querySelector('tr[data-field="src_ip"]').className).toContain('p2p-row-dirty')
  expect(b.view.container.querySelector('tr[data-field="user_agent"]').className).toContain('p2p-row-dirty')
  expect(b.view.container.querySelector('tr[data-field="src_ip"]').textContent).toContain('未匹配')
})

// ------------------------------------------------------------ 切片 5：带值映射行置灰并指路

test('带值映射行：改判禁用并指路枚举取消映射；清除可用（clear 不拒带值映射行）', async () => {
  const b = await openedPanel()

  // result_code 行带值映射（fixture：mappings 非空）→ 改判按钮 disabled + title 指路
  const row = b.view.container.querySelector('tr[data-field="result_code"]')
  expect(row, 'fixture 应有带值映射行 result_code').toBeTruthy()
  const rejudge = row.querySelector('button[title="已带值映射：请先取消值映射（枚举子模块）再改判"]')
  expect(rejudge, '改判按钮应带指路 title').toBeTruthy()
  expect(rejudge.disabled).toBe(true)

  // 清除按钮在场且可用（clear 不拒带值映射行）
  const clear = row.querySelector('button[title="清除归属映射（值映射保留）"]')
  expect(clear).toBeTruthy()
  expect(clear.disabled).toBe(false)

  // 清除 → 草稿（不经过改判编辑框）
  clear.click()
  await b.runtime.flush()
  const text = b.view.container.textContent ?? ''
  expect(text).toContain('草稿 v1')
  expect(text).toContain('已改 1 项（未生成正式产物）')
})

// ------------------------------------------------------------ 切片 6：应用出新产物（真实脚本）

test('应用草稿：真实 mapping_adjust.py 落盘新产物（旧产物不变、草稿自动丢弃）', async () => {
  const b = await openedPanel()

  // 改动一处：清除 result_code 的归属映射（带值映射行，clear 合法）
  const row = b.view.container.querySelector('tr[data-field="result_code"]')
  row.querySelector('button[title="清除归属映射（值映射保留）"]').click()
  await b.runtime.flush()
  expect(b.view.container.textContent).toContain('已改 1 项')

  // 应用：经 /api/p2p draft.apply → host 半应用服务 → 真实 mapping_adjust.py
  b.view.getByText('应用草稿').click()
  // 脚本执行以秒计——轮询等成功卡
  await vi.waitFor(() => {
    expect(b.view.container.textContent).toContain('已生成正式产物（旧产物不变）')
  }, { timeout: 30_000 })

  // 成功卡：产物路径可见；草稿自动丢弃（版本栏消失）
  const text = b.view.container.textContent ?? ''
  expect(text).not.toContain('已改 1 项')
  expect(text).not.toContain('草稿 v1')

  // 落盘断言：临时 fixture 目录里出现 <输入名>_归属调整.json，且内容里
  // result_code 条目的 field 已清空（真实脚本写的，不是插件编的）
  const files = readdirSync(b.fixture.dir)
  const artifact = files.find((name) => name.endsWith('_归属调整.json'))
  expect(artifact, `应有归属调整产物（现有：${files.join(', ')}）`).toBeTruthy()
  const doc = JSON.parse(readFileSync(join(b.fixture.dir, artifact), 'utf8'))
  const target = doc.find((entity) => entity.name === '告警_json_子规则')
  const cleared = target.normalize.find((entry) => entry.index === 'result_code')
  expect(cleared.field, 'result_code 的归属应已被真实脚本清空').toBe(null)
  // Base64 导出（平台可导入）也应落盘（技能缺省命名：时间戳 %Y%m%d_%H%M）
  expect(files.some((name) => /^归属调整配置_\d{8}_\d{4}\.txt$/.test(name))).toBe(true)
})

// ------------------------------------------------------------ 切片 7：失败保草稿并指路

test('失败保草稿：脚本拒绝时草稿保留、出错行标红、错误码与去处文案可见', async () => {
  const b = await openedPanel()

  // 草稿：清除 result_code 的归属映射
  const row = b.view.container.querySelector('tr[data-field="result_code"]')
  row.querySelector('button[title="清除归属映射（值映射保留）"]').click()
  await b.runtime.flush()
  expect(b.view.container.textContent).toContain('草稿 v1')

  // 输入产物在应用前消失（真实失败形态：文件被移动/删除）→ 脚本 config_required
  unlinkSync(join(b.fixture.dir, 'mapped-subrules.json'))

  b.view.getByText('应用草稿').click()
  await vi.waitFor(() => {
    expect(b.view.container.textContent).toContain('应用被拒（config_required）')
  }, { timeout: 30_000 })

  // 指路文案（错误码 → 去处）与草稿保留并存
  const text = b.view.container.textContent ?? ''
  expect(text).toContain('输入产物文件缺失：重新打开映射表核对路径')
  expect(text).toContain('草稿 v1')
  expect(text).toContain('已改 1 项（未生成正式产物）')
  // 出错行标红（message 不点名行 → 整批兜底标红）
  const rejectedRow = b.view.container.querySelector('tr[data-field="result_code"]')
  expect(rejectedRow.className).toContain('p2p-row-rejected')
})

// ------------------------------------------------------------ 切片 8：事件标注链路

test('事件标注页签：已标注/待人工确认并陈、级别只展示、⚠️ 覆盖警告常驻', async () => {
  const b = await openedPanel()

  // 切到事件标注页签
  b.view.getByRole('tab', { name: '事件标注' }).click()
  await b.runtime.flush()

  const text = b.view.container.textContent ?? ''
  // ⚠️ 覆盖警告（故事 35：重新跑映射覆盖补判以前明示）
  expect(text).toContain('⚠️ 重新执行字段映射')
  // 主机行：已标注（暴力破解），级别联动只展示
  expect(text).toContain('暴力破解')
  expect(text).toContain('（随事件名称联动）')
  // 告警行：名单外残留原值如实展示 → 待人工确认
  expect(text).toContain('可疑登录')
  expect(text).toContain('不在 22 个固定分类内')
  expect(text).toContain('待人工确认')
  // 级别列没有可点选入口（表头即声明「联动」；行内无级别按钮）
  const alarmRow = b.view.container.querySelector('tr[data-subrule="告警_json_子规则"]')
  expect(alarmRow.querySelector('td button[title*="级别"]')).toBeNull()
})

test('事件补判：22 分类分组下拉选名落草稿；应用走真实 field-adjust 两步落盘', async () => {
  const b = await openedPanel()
  b.view.getByRole('tab', { name: '事件标注' }).click()
  await b.runtime.flush()

  // 告警行（名单外残留）→ 改标注 → 编辑态：分组下拉 + 原值提示
  const alarmRow = () => b.view.container.querySelector('tr[data-subrule="告警_json_子规则"]')
  alarmRow().querySelector('button.p2p-cellbtn').click()
  await b.runtime.flush()
  expect(b.view.container.querySelector('input[data-edit-event="告警_json_子规则"]')).toBeTruthy()
  const text = b.view.container.textContent ?? ''
  expect(text).toContain('原值：')
  expect(text).toContain('威胁组（事件级别：')
  expect(text).toContain('非威胁组（事件级别：')

  // 从 DOM 拿非威胁组分类（不复制名单——名单来自技能单一事实源数据）：
  // 选项顺序 = 威胁组在前、非威胁组在后 → 取最后一个（非威胁组末项）。
  const optionButtons = [...b.view.container.querySelectorAll('button.p2p-eventopt')]
  expect(optionButtons.length).toBeGreaterThan(0)
  const picked = optionButtons[optionButtons.length - 1]
  const pickedName = picked.querySelector('span').textContent
  const pickedLevel = picked.querySelector('.lv').textContent
  picked.click()
  await b.runtime.flush()

  // 草稿：setEvent 操作计入（版本 v1，已改 1 项）
  const draftText = b.view.container.textContent ?? ''
  expect(draftText).toContain('草稿 v1')
  expect(draftText).toContain('已改 1 项（未生成正式产物）')
  expect(draftText).toContain(pickedName)

  // 应用：字段段无改动 → 只走事件段（field-adjust 删+加两步，真实脚本）
  b.view.getByText('应用草稿').click()
  await vi.waitFor(() => {
    expect(b.view.container.textContent).toContain('已生成正式产物（旧产物不变）')
  }, { timeout: 30_000 })

  // 成功卡带事件标注结果行（前后值 + 自动两步说明）
  const doneText = b.view.container.textContent ?? ''
  expect(doneText).toContain('事件标注：告警_json_子规则 「可疑登录」→「' + pickedName + '」')
  expect(doneText).toContain('自动两步：先删绑定对、再重新标注')

  // 落盘断言：混合链一份终产物（原产物名 + 技能缺省后缀），事件名称与联动
  // 级别由真实脚本写入
  const files = readdirSync(b.fixture.dir)
  const artifact = files.find((name) => name.endsWith('_修改后.json'))
  expect(artifact, `应有事件标注产物（现有：${files.join(', ')}）`).toBeTruthy()
  const doc = JSON.parse(readFileSync(join(b.fixture.dir, artifact), 'utf8'))
  const entity = doc.find((item) => item.name === '告警_json_子规则')
  const readBound = (field) => {
    const filters = [
      ...((entity.parser && Array.isArray(entity.parser.filter)) ? entity.parser.filter : []),
      ...(Array.isArray(entity.parser_filter_tail) ? entity.parser_filter_tail : []),
    ]
    for (const filter of filters) {
      if (filter && filter.name === 'addFields' && filter.id === '' && filter.fields
        && typeof filter.fields[field] === 'string') return filter.fields[field]
    }
    for (const entry of entity.normalize ?? []) {
      if (entry && entry.index === field) {
        const result = Array.isArray(entry.result) && entry.result.length > 0 ? entry.result[0] : ''
        return result !== '' ? result : (typeof entry.value === 'string' ? entry.value : '')
      }
    }
    return ''
  }
  expect(readBound('事件名称')).toBe(pickedName)
  expect(readBound('事件级别')).toBe(pickedLevel)
})

// ------------------------------------------------------------ 切片 9（#13）：直达与回放

test('#13 跃迁直达：结果实时到达自动拉起右栏页签（openTabIn·reveal），不弹模态；回放历史不拉起（故事 23）', async () => {
  // 0.2.x 线形态（无 better-sidebar，原生 sidebarRight 全功能）
  const b = await bench({ live: true, betterSidebar: null })
  expect(b.view.container.textContent).toContain('正在打开…')
  expect(b.sidebar.openTabIn).not.toHaveBeenCalled()

  // 结果实时到达（跃迁）→ 拉起右栏页签：openTabIn(会话, 页签类型, revealIfOpened)
  await b.appendResult()
  expect(b.sidebar.openTabIn).toHaveBeenCalledTimes(1)
  expect(b.sidebar.openTabIn).toHaveBeenCalledWith('s-e2e', 'parser-mapping-review', { revealIfOpened: true })
  // 定案：直达开页签，不自动弹全屏模态
  expect(b.view.container.querySelector('.p2p-modal-backdrop')).toBeNull()

  // 回放：结果预置在历史里（默认 bench 形态）→ 同一个组件、无跃迁 → 不拉起
  const replay = await bench({ betterSidebar: null })
  expect(replay.view.container.textContent).toContain('src_ip→源地址')
  expect(replay.sidebar.openTabIn).not.toHaveBeenCalled()
  expect(replay.sidebar.openTab).not.toHaveBeenCalled()
  // 直接断言：回放不写会话记忆（Spec 轴 nit 4——不只靠「未拉起」间接证）
  expect(replay.view.container.querySelector('.p2p-dock-pill')).toBeNull()
})

test('#13 胶囊：跃迁后常驻输入区（计数徽标），点击再拉起页签；无右栏服务的宿主降级直开模态', async () => {
  // 回放：不写会话记忆 → 胶囊不在场（不亮不弹，故事 23 的被动面）
  const r = await bench({ betterSidebar: null })
  expect(r.view.container.querySelector('.p2p-dock-pill')).toBeNull()

  // live：跃迁写会话记忆 → 胶囊出现在输入区并带计数（0.2.x 线形态）
  const b = await bench({ live: true, betterSidebar: null })
  expect(b.view.container.querySelector('.p2p-dock-pill')).toBeNull()
  await b.appendResult()
  const pill = b.view.container.querySelector('.p2p-dock-pill')
  expect(pill).toBeTruthy()
  expect(pill.textContent).toContain('映射表')
  expect(pill.textContent).toContain('未匹配 2')
  expect(pill.textContent).toContain('事件待确认 2')

  // 点击 → 再拉起页签（跃迁已拉过一次）；不弹全屏模态
  pill.click()
  await b.runtime.flush()
  expect(b.sidebar.openTabIn).toHaveBeenCalledTimes(2)
  expect(b.view.container.querySelector('.p2p-modal-backdrop')).toBeNull()

  // 降级：右栏服务在但没有 open 方法、better-sidebar 也不在（老宿主形态）
  // → 点击胶囊直接开宽表模态
  const d = await bench({ live: true, sidebarRight: {}, betterSidebar: null })
  await d.appendResult()
  d.view.container.querySelector('.p2p-dock-pill').click()
  await d.runtime.flush()
  expect(d.view.container.querySelector('.p2p-modal-backdrop')).toBeTruthy()
  expect(d.view.container.textContent).toContain('原始字段')
})

test('#13 右栏页签：sidebarRightTabs 就绪即注册类型（id/kind/priority/guide）与内容体', async () => {
  const b = await bench()
  expect(b.sidebarTabs.register).toHaveBeenCalledTimes(1)
  const entry = b.sidebarTabs.register.mock.calls[0][0]
  // 类型定址：id = 槽键，kind = openTabIn 定址（与跃迁测试断言的常量同源）
  expect(entry.id).toBe('parser2plugin:mapping-review')
  expect(entry.kind).toBe('parser-mapping-review')
  expect(entry.priority).toBe('builtin')
  expect(entry.title()).toBe('标准字段映射表')
  expect(Array.isArray(entry.guide)).toBe(true)
  expect(entry.guide[0].title()).toBe('标准字段映射表')
})

test('#13 openTab 回退：宿主只有 openTab（0.2.2 线形态）时跃迁与胶囊仍直达页签', async () => {
  const b = await bench({
    live: true,
    sidebarRight: { openResource: vi.fn(), openTab: vi.fn() },
    betterSidebar: null,
  })
  await b.appendResult()
  // openTabIn 缺失 → openTab 回退：页签类型定址 + revealIfOpened 不变
  expect(b.sidebar.openTabIn).toBeUndefined()
  expect(b.sidebar.openTab).toHaveBeenCalledTimes(1)
  expect(b.sidebar.openTab).toHaveBeenCalledWith('parser-mapping-review', { revealIfOpened: true })
  b.view.container.querySelector('.p2p-dock-pill').click()
  await b.runtime.flush()
  expect(b.sidebar.openTab).toHaveBeenCalledTimes(2)
})

test('#13 better-sidebar 路线（0.1.2 线真机形态）：registerTab 挂进实际右栏，跃迁走 openTab 带会话定址，badge 亮待处理计数', async () => {
  // 真机完整形态：betterSidebar 服务在（dsh-better-sidebar provide），原生
  // sidebarRight/sidebarRightTabs 形同虚设（0.1.2-alpha.2 checkout 三证闭环：
  // 无此服务、空目录、root 无登记）。ui-chat 硬依赖 sidebarRight（0.2.2 线
  // bench 必须提供）——给空壳，插件的原生三路对空壳全空收场，better-sidebar 路接管。
  const b = await bench({
    live: true,
    sidebarRight: {},
    sidebarRightTabs: null,
  })
  await b.appendResult()

  // 注册：registerTab 挂进 better-sidebar（id/title/single/badge/component）
  expect(b.betterSidebar.registerTab).toHaveBeenCalledTimes(1)
  const desc = b.betterSidebar.registerTab.mock.calls[0][0]
  expect(desc.id).toBe('parser2plugin:mapping-review')
  expect(desc.title).toBe('标准字段映射表')
  expect(desc.single).toBe(true)
  expect(typeof desc.component).toBe('function')

  // badge：未匹配 2 + 事件待确认 2 = 4（真机右栏 tab 条上的计数徽标）
  expect(desc.badge(undefined, { sessionId: 's-e2e' })).toBe(4)
  expect(desc.badge(undefined, { sessionId: 's-other' })).toBeNull()

  // 内容体：scope.sessionId → 会话级表记忆。component 返回的是 React 元素
  // （内部 useSyncExternalStore）——用 testing-library 真渲染再断言可见文本。
  const rendered = render(React.createElement(() => desc.component({ scope: { sessionId: 's-e2e' } })))
  expect(rendered.container.textContent).toContain('共 10 个字段')
  expect(rendered.container.textContent).toContain('打开大表')
  rendered.unmount()

  // 直达：跃迁走 betterSidebar.openTab（type + 会话 scope），原生侧不碰
  expect(b.betterSidebar.openTab).toHaveBeenCalledTimes(1)
  expect(b.betterSidebar.openTab).toHaveBeenCalledWith({ type: 'parser2plugin:mapping-review' }, { sessionId: 's-e2e' })
  expect(b.sidebar.openTab).toBeUndefined()

  // 胶囊点击 → 同一条 better-sidebar 直达路
  b.view.container.querySelector('.p2p-dock-pill').click()
  await b.runtime.flush()
  expect(b.betterSidebar.openTab).toHaveBeenCalledTimes(2)
})

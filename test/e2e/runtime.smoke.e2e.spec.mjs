import { expect, test } from 'vitest'
import { SlotTestRuntime } from '@deepseek-ai/dsh-client-test-runtime'

test('SlotTestRuntime 在 vitest/jsdom 下可用', async () => {
  const rt = await SlotTestRuntime.create()
  expect(typeof rt.ctx).toBe('object')
  expect(typeof rt.slots).toBe('object')
  await rt.dispose()
})

import test from 'node:test'
import assert from 'node:assert/strict'
import { query } from '../bridge/hybrid-query.mjs'
import { encodeNeuraleseIntent } from '../bridge/neuralese-intent.mjs'
import { attachNeuralOrigin, createNeuralOrigin, neuralOriginOf } from '../bridge/neural-origin.mjs'
import { pivexAnswer } from '../bridge/pivex-challenge.mjs'

test('native Pivex command stays on the current turn and returns a zero-cost report', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', () => { throw new Error('unexpected network request') })
  const onConversationUpdate = t.mock.fn()
  const text = 'Pivex balance 10420 equity 10380 days 3'
  const origin = createNeuralOrigin('pivex-test-1')
  const message = attachNeuralOrigin({
    message: { content: [{ type: 'text', text }] },
    neuralese_intent: encodeNeuraleseIntent(text, { turnId: origin.turnId }),
  }, origin)
  const stream = query({ prompt: [message], options: {
    initialTurns: [{ role: 'user', text: 'Pivex balance 11000 best day 500' }],
    onConversationUpdate,
  } })
  const events = []
  for await (const event of stream) events.push(event)
  assert.deepEqual(events.map(e => e.type), ['system', 'stream_event', 'result'])
  const [, delta, result] = events
  assert.equal(delta.event.delta.text, pivexAnswer(text))
  assert.equal(result.result, delta.event.delta.text)
  assert.equal(result.subtype, 'success')
  assert.equal(result.total_cost_usd, 0)
  assert.equal(neuralOriginOf(result), origin)
  assert.match(result.result, /Best day unknown/)
  assert.equal(fetch.mock.callCount(), 0)
  assert.equal(onConversationUpdate.mock.callCount(), 0)
})

test('unsupported Pivex actions receive local help and no network calls', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', () => { throw new Error('unexpected network request') })
  const prompts = ['Pivex buy $20', 'Pivex login secret', 'Pivex']
  const results = []
  for await (const e of query({ prompt: prompts.map(content => ({ message: { content } })) })) {
    if (e.type === 'result') results.push(e.result)
  }
  assert.deepEqual(results, prompts.map(pivexAnswer))
  assert.equal(fetch.mock.callCount(), 0)
})

test('interrupted reports do not complete after cancellation', async () => {
  const stream = query({ prompt: [{ message: { content: 'Pivex balance 10000' } }] })
  assert.equal((await stream.next()).value.type, 'system')
  assert.equal((await stream.next()).value.type, 'stream_event')
  await stream.interrupt()
  assert.equal((await stream.next()).done, true)
})

import test from 'node:test'
import assert from 'node:assert/strict'
import { createStockTools } from '../bridge/stock-tools.mjs'
import { composeToolUnion } from '../bridge/tool-registry.mjs'
import { callThroughNeuralese } from '../bridge/neuralese-project-tools.mjs'

const token = 'synthetic-test-credential-only-000000000000'
const environment = { NORI_STOCK_TOKEN: token, NORI_STOCK_URL: 'http://127.0.0.1:3000' }
const context = { marketData: 'simulated', execution: 'paper', account: 'demo-paper' }
const reply = (tool, data = {}) => new Response(JSON.stringify({ tool, ok: true, data, context }))
const parse = async promise => JSON.parse(await promise)

test('monitor exposes nine bounded stock tools; paper exposes all ten', () => {
  const monitor = createStockTools({ environment })
  assert.equal(monitor.definitions.length, 9)
  assert.ok(!monitor.definitions.some(x => x.function.name === 'stock_place_paper_trade'))
  assert.deepEqual(monitor.definitions.find(x => x.function.name === 'stock_run_monitor_cycle').function.parameters.properties.execute.enum, [false])
  const paper = createStockTools({ environment: { ...environment, NORI_STOCK_MODE: 'paper' } })
  assert.equal(paper.definitions.length, 10)
  assert.ok(paper.definitions.every(x => x.function.parameters.additionalProperties === false))
  monitor.close(); paper.close()
})

test('both execution paths are refused in monitor mode before dispatch', async () => {
  const tools = createStockTools({ environment, fetcher: () => assert.fail('execution bypass') })
  for (const [name, args] of [
    ['stock_place_paper_trade', { symbol: 'NVDA', side: 'BUY', quantity: 1 }],
    ['stock_run_monitor_cycle', { execute: true }],
  ]) {
    const result = await parse(tools.call(name, args))
    assert.equal(result.ok, false); assert.equal(result.outcome, 'not_sent')
    assert.deepEqual(result.context, context)
  }
})

test('strict arguments cannot grant permission or select an upstream endpoint', async () => {
  const tools = createStockTools({ environment, fetcher: () => assert.fail('invalid request sent') })
  for (const [name, args] of [
    ['stock_run_monitor_cycle', { execute: 'true' }],
    ['stock_run_monitor_cycle', { execute: false, mode: 'paper' }],
    ['stock_run_monitor_cycle', { trigger: 'privileged' }],
    ['stock_get_market_quote', { symbol: 'NVDA', url: 'http://example.invalid' }],
    ['stock_get_market_quote', { symbol: '../x' }],
    ['stock_create_price_alert', { symbol: 'NVDA', direction: 'ABOVE', target: Infinity }],
    ['stock_get_portfolio', []],
    ['place_real_trade', {}],
  ]) await assert.rejects(tools.call(name, args))
})

test('only literal-loopback origins are accepted and missing credentials fail before I/O', async () => {
  for (const url of ['http://localhost:3000', 'http://[::1]:3000', 'https://127.0.0.1', 'http://127.0.0.1:3000/api', 'http://127.0.0.1:3000?x=1', 'http://example.invalid', 'http://u:p@127.0.0.1:3000']) {
    const tools = createStockTools({ environment: { ...environment, NORI_STOCK_URL: url }, fetcher: () => assert.fail('unsafe URL') })
    assert.equal((await parse(tools.call('stock_get_portfolio'))).outcome, 'not_sent')
  }
  const missing = createStockTools({ environment: {}, fetcher: () => assert.fail('missing credential') })
  assert.equal((await parse(missing.call('stock_get_portfolio'))).ok, false)
})

test('native union → Neuralese → HTTP records a no-orders monitor call', async () => {
  const requests = []
  const adapter = createStockTools({ environment, fetcher: async (url, options) => {
    requests.push({ url, options })
    const body = JSON.parse(options.body)
    return reply(body.tool, { run: { id: 8, summary: 'Synthetic fixture monitor' }, executionEnabled: false, executedOrders: 0 })
  } })
  const union = composeToolUnion([{ key: 'stocks', tools: adapter }])
  const result = JSON.parse(await callThroughNeuralese(union, 'stock_run_monitor_cycle', {}, {}, 'stock_fixture_1', 'Check my simulated watchlist'))
  assert.equal(result.ok, true); assert.equal(result.data.executedOrders, 0)
  assert.deepEqual(result.context, context)
  assert.equal(requests.length, 1)
  assert.equal(requests[0].url, 'http://127.0.0.1:3000/api/agent/tool')
  assert.equal(requests[0].options.redirect, 'error')
  assert.equal(requests[0].options.headers.authorization, `Bearer ${token}`)
  assert.deepEqual(JSON.parse(requests[0].options.body).args, { execute: false, trigger: 'nori' })
  assert.ok(!JSON.stringify(result).includes(token))
  await union.close()
})

test('paper orders preserve the server risk rejection; host mode cannot override it', async () => {
  let calls = 0
  const tools = createStockTools({ environment: { ...environment, NORI_STOCK_MODE: 'paper' }, fetcher: async () => {
    calls++; return new Response(JSON.stringify({ ok: false, error: 'Autonomous paper execution disabled.' }), { status: 403 })
  } })
  const result = await parse(tools.call('stock_place_paper_trade', { symbol: 'nvda', side: 'BUY', quantity: 1 }))
  assert.equal(calls, 1); assert.equal(result.outcome, 'rejected'); assert.equal(result.httpStatus, 403)
})

test('rejected paper-order receipt retains its ID and sanitized reason', async () => {
  const tools = createStockTools({ environment: { ...environment, NORI_STOCK_MODE: 'paper' }, fetcher: async () =>
    new Response(JSON.stringify({ tool: 'place_paper_trade', ok: false, context, error: 'Position limit reached.',
      data: { id: 81, status: 'REJECTED', symbol: 'NVDA', side: 'BUY', quantity: 1, reason: `Position limit reached. ${token}` },
    }), { status: 400 }) })
  const result = await parse(tools.call('stock_place_paper_trade', { symbol: 'NVDA', side: 'BUY', quantity: 1 }))
  assert.equal(result.ok, false); assert.equal(result.outcome, 'rejected')
  assert.equal(result.data.id, 81); assert.equal(result.data.status, 'REJECTED')
  assert.ok(!JSON.stringify(result).includes(token)); assert.match(result.data.reason, /\[redacted\]/)
})

test('portfolio remains structured with totals, settings and honest row counts within a small budget', async () => {
  const data = {
    account: { id: 1, name: 'Demo account', cash: 100000, initialCash: 100000 },
    stats: { cash: 100000, equity: 105000, marketValue: 5000, totalPnl: 5000, openPositions: 12 },
    agent: { name: 'Atlas', autonomous: false, monitoring: true, maxPositions: 12, maxDailyTrades: 8, positionSizePct: 8 },
    positions: Array.from({ length: 12 }, (_, i) => ({ id: i, symbol: 'NVDA', shares: 1, avgCost: 20, price: 21,
      marketValue: 21, unrealizedPnl: 1, unrealizedPnlPct: 5, quote: { huge: 'x'.repeat(1000) } })),
    orders: Array.from({ length: 20 }, (_, i) => ({ id: i, status: 'FILLED', symbol: 'NVDA', side: 'BUY', quantity: 1, price: 20, total: 20, reason: 'Synthetic fixture' })),
    alerts: Array.from({ length: 9 }, (_, i) => ({ id: i, symbol: 'NVDA', direction: 'ABOVE', target: 25, triggered: false })),
  }
  const tools = createStockTools({ environment, fetcher: async () => reply('get_portfolio', data) })
  for (const maxBytes of [5500, 1400]) {
    const text = await tools.call('stock_get_portfolio', {}, { maxBytes })
    const result = JSON.parse(text)
    assert.ok(Buffer.byteLength(text) <= maxBytes)
    assert.equal(result.ok, true); assert.equal(result.data.account.cash, 100000)
    assert.equal(result.data.stats.equity, 105000); assert.equal(result.data.agent.maxDailyTrades, 8)
    assert.equal(result.data.counts.positions.total, 12); assert.equal(result.data.counts.orders.total, 20)
    assert.equal(result.data.counts.alerts.total, 9)
    for (const key of ['positions', 'orders', 'alerts']) assert.equal(result.data.counts[key].returned, result.data[key].length)
    assert.equal(result.data.truncated, true); assert.equal(result.data.fieldsProjected, true)
    assert.match(result.data.countsScope, /upstream recent-history window/)
    assert.ok(!text.includes('huge')); assert.equal(result.dataPreview, undefined)
  }
})

test('malformed or wrong-mode success receipts do not become confirmed results', async () => {
  for (const receipt of [
    { ok: true, tool: 'get_portfolio', data: {} },
    { ok: true, tool: 'get_portfolio', data: {}, context: { ...context, marketData: 'live' } },
    { ok: true, tool: 'different_tool', data: {}, context },
  ]) {
    const tools = createStockTools({ environment, fetcher: async () => new Response(JSON.stringify(receipt)) })
    assert.equal((await parse(tools.call('stock_get_portfolio'))).ok, false)
  }
})

test('uncertain mutations are not retried or reported as failed execution', async () => {
  let calls = 0
  const tools = createStockTools({ environment: { ...environment, NORI_STOCK_MODE: 'paper' }, fetcher: async () => {
    calls++; throw Error('Connection lost after request submission')
  } })
  const result = await parse(tools.call('stock_place_paper_trade', { symbol: 'NVDA', side: 'BUY', quantity: 1 }))
  assert.equal(calls, 1); assert.equal(result.ok, false); assert.equal(result.outcome, 'unknown')
  assert.match(result.error, /before retrying/)
})

test('cancellation before submission prevents I/O; timeout after a mutation remains uncertain', async () => {
  const stop = new AbortController(); stop.abort()
  const canceled = createStockTools({ environment, signal: stop.signal, fetcher: () => assert.fail('canceled I/O') })
  await assert.rejects(canceled.call('stock_get_portfolio'), { name: 'AbortError' })
  let calls = 0
  const timed = createStockTools({ environment, timeoutMs: 5, fetcher: (_url, options) => {
    calls++
    return new Promise((_resolve, reject) => {
      const keepAlive = setTimeout(() => reject(Error('test timeout did not abort')), 1000)
      options.signal.addEventListener('abort', () => { clearTimeout(keepAlive); reject(options.signal.reason) }, { once: true })
    })
  } })
  const result = await parse(timed.call('stock_add_watch_symbol', { symbol: 'NVDA' }))
  assert.equal(calls, 1); assert.equal(result.outcome, 'unknown')
})

test('result bound keeps a real paper-order ID and explicit simulation and truncation labels', async () => {
  const tools = createStockTools({ environment: { ...environment, NORI_STOCK_MODE: 'paper' }, fetcher: async () => reply('place_paper_trade', {
    id: 42, status: 'FILLED', symbol: 'NVDA', side: 'BUY', quantity: 1, price: 20, total: 20, longNote: 'x'.repeat(20000),
  }) })
  const result = await tools.call('stock_place_paper_trade', { symbol: 'NVDA', side: 'BUY', quantity: 1 }, { maxBytes: 1400 })
  assert.ok(Buffer.byteLength(result) <= 1400)
  const parsed = JSON.parse(result)
  assert.equal(parsed.ok, true); assert.equal(parsed.data.id, 42); assert.equal(parsed.truncated, true)
  assert.deepEqual(parsed.context, context)
})

test('chart sampling is disclosed, credentials are redacted, and close cancels later calls', async () => {
  const tools = createStockTools({ environment, fetcher: async () => reply('get_market_series', {
    points: Array.from({ length: 100 }, (_, index) => ({ time: index, price: index + 1 })), quote: { debug: token },
  }) })
  const result = await parse(tools.call('stock_get_market_series', { symbol: 'NVDA' }))
  assert.equal(result.data.points.length, 24); assert.equal(result.data.pointsSampled, true)
  assert.equal(result.data.sourcePointCount, 100); assert.equal(result.data.quote.debug, '[redacted]')
  tools.close()
  await assert.rejects(tools.call('stock_get_portfolio'), { name: 'AbortError' })
})

import { randomUUID } from 'node:crypto'

// AgentTrade Lab is a simulated market and demo paper account. This adapter is
// one tool family in Nori's existing loop; it does not create another agent.
const CONTEXT = Object.freeze({ marketData: 'simulated', execution: 'paper', account: 'demo-paper' })
const PREFIX = 'stock_'
const MUTATIONS = new Set(['place_paper_trade', 'add_watch_symbol', 'remove_watch_symbol', 'create_price_alert', 'run_monitor_cycle'])
const SYMBOL = { type: 'string', minLength: 1, maxLength: 10, pattern: '^[A-Za-z.]{1,10}$' }
const TEXT = { type: 'string', maxLength: 512 }
const def = (name, description, properties = {}, required = []) => ({ type: 'function', function: {
  name: PREFIX + name, description: `${description} Uses simulated prices and a demo paper account; never real-money trading.`,
  parameters: { type: 'object', additionalProperties: false, properties, required },
} })
const DEFINITIONS = [
  def('get_market_quote', 'Read a simulated stock quote and its timestamp.', { symbol: SYMBOL }, ['symbol']),
  def('get_market_series', 'Read simulated chart points; large series are explicitly sampled.', {
    symbol: SYMBOL, range: { type: 'string', enum: ['1D', '1W', '1M', '3M'], default: '1D' },
  }, ['symbol']),
  def('list_watchlist', 'Read the saved simulated-stock watchlist.'),
  def('get_portfolio', 'Read the demo paper account, positions, recent orders, alerts and settings.'),
  def('place_paper_trade', 'Submit one paper market order. Available only in host-configured paper mode; server risk checks still apply.', {
    symbol: SYMBOL, side: { type: 'string', enum: ['BUY', 'SELL'] },
    quantity: { type: 'number', minimum: 0.000001 }, reason: TEXT,
  }, ['symbol', 'side', 'quantity']),
  def('add_watch_symbol', 'Save a ticker to the simulated-stock watchlist.', { symbol: SYMBOL }, ['symbol']),
  def('remove_watch_symbol', 'Remove a ticker from the saved simulated-stock watchlist.', { symbol: SYMBOL }, ['symbol']),
  def('create_price_alert', 'Save an above/below simulated-price alert. Saving alone does not enable background checks or notifications.', {
    symbol: SYMBOL, direction: { type: 'string', enum: ['ABOVE', 'BELOW'] }, target: { type: 'number', minimum: 0.01 }, note: TEXT,
  }, ['symbol', 'direction', 'target']),
  def('run_monitor_cycle', 'Run one monitoring cycle and save its analysis and alert state. execute=false sends no orders; this still writes history.', {
    execute: { type: 'boolean', default: false },
  }),
  def('get_agent_config', 'Read paper-agent settings and execution limits.'),
]

function endpoint(value) {
  const input = String(value || 'http://127.0.0.1:3000').trim()
  // Match the service's supported IPv4 listener. No DNS names, userinfo,
  // alternate loopback spellings, path, query or redirect.
  if (!/^http:\/\/127\.0\.0\.1(?::[0-9]{1,5})?\/?$/.test(input)) {
    throw Error('NORI_STOCK_URL must use the HTTP 127.0.0.1 origin, such as http://127.0.0.1:3000.')
  }
  return new URL(input).origin
}

function checkedArgs(definition, value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
      || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) throw Error('Stock arguments must be one JSON object.')
  const { properties, required } = definition.function.parameters
  if (Object.keys(value).some(key => !Object.hasOwn(properties, key))) throw Error('Unknown stock-tool argument.')
  if (required.some(key => !Object.hasOwn(value, key))) throw Error('Missing required stock-tool argument.')
  const args = {}
  for (const [key, item] of Object.entries(value)) {
    const schema = properties[key]
    if (typeof item !== schema.type || schema.type === 'number' && !Number.isFinite(item)) throw Error(`Invalid ${key} type.`)
    if (schema.enum && !schema.enum.includes(item)) throw Error(`Invalid ${key} value.`)
    if (schema.type === 'number' && item < schema.minimum) throw Error(`Invalid ${key} value.`)
    if (schema.type === 'string' && (item.length > schema.maxLength || item.length < (schema.minLength ?? 0))) throw Error(`Invalid ${key} length.`)
    if (key === 'symbol' && !/^[A-Za-z.]{1,10}$/.test(item)) throw Error('Invalid stock ticker.')
    args[key] = key === 'symbol' ? item.toUpperCase() : item
  }
  return args
}

async function boundedBody(response) {
  const reader = response.body?.getReader()
  if (!reader) throw Error('Stock service returned no response body.')
  const chunks = []
  let size = 0
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > 128 * 1024) throw Error('Stock service response is too large.')
      chunks.push(Buffer.from(value))
    }
  } finally { await reader.cancel().catch(() => {}) }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

function redact(value, secret) {
  if (typeof value === 'string') return value.split(secret).join('[redacted]')
  if (Array.isArray(value)) return value.map(item => redact(item, secret))
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [redact(key, secret), redact(item, secret)]))
  return value
}

function compactPortfolio(data, maxBytes) {
  let textClipped = false
  const pick = (record, fields, textLimit = 120) => Object.fromEntries(fields
    .filter(key => Object.hasOwn(record ?? {}, key) && (record[key] === null || ['number', 'string', 'boolean'].includes(typeof record[key])))
    .map(key => {
      const value = record[key]
      if (typeof value !== 'string' || value.length <= textLimit) return [key, value]
      textClipped = true
      return [key, value.slice(0, textLimit) + '…']
    }))
  const lists = { positions: Array.isArray(data.positions) ? data.positions : [],
    orders: Array.isArray(data.orders) ? data.orders : [], alerts: Array.isArray(data.alerts) ? data.alerts : [] }
  const output = {
    account: pick(data.account, ['id', 'name', 'cash', 'initialCash'], 64),
    stats: pick(data.stats, ['equity', 'cash', 'marketValue', 'investedPct', 'totalPnl', 'totalPnlPct', 'dayPnl', 'openPositions']),
    positions: lists.positions.slice(0, 8).map(row => pick(row, ['id', 'symbol', 'shares', 'avgCost', 'price', 'marketValue', 'unrealizedPnl', 'unrealizedPnlPct'])),
    orders: lists.orders.slice(0, 4).map(row => pick(row, ['id', 'symbol', 'side', 'quantity', 'price', 'total', 'status', 'reason', 'source', 'createdAt'])),
    alerts: lists.alerts.slice(0, 4).map(row => pick(row, ['id', 'symbol', 'direction', 'target', 'triggered', 'note', 'triggeredAt'])),
    agent: pick(data.agent, ['name', 'strategy', 'autonomous', 'monitoring', 'positionSizePct', 'maxPositions', 'stopLossPct', 'takeProfitPct', 'maxDailyTrades'], 64),
    counts: {}, countsScope: 'service response; orders are an upstream recent-history window',
    fieldsProjected: true, truncated: false,
  }
  const updateCounts = () => {
    output.counts = Object.fromEntries(Object.entries(lists).map(([key, rows]) => [key, { total: rows.length, returned: output[key].length }]))
    output.truncated = textClipped || Object.entries(lists).some(([key, rows]) => output[key].length < rows.length)
  }
  updateCounts()
  const limit = Math.min(5000, Number.isFinite(maxBytes) ? maxBytes - 300 : 5000)
  // Keep account totals and settings usable under a small tool context. Trim
  // list rows explicitly before falling back to a generic text preview.
  while (Buffer.byteLength(JSON.stringify(output)) > limit) {
    const candidates = ['positions', 'orders', 'alerts'].filter(key => output[key].length)
    if (!candidates.length) break
    candidates.sort((a, b) => Buffer.byteLength(JSON.stringify(output[b])) - Buffer.byteLength(JSON.stringify(output[a])))
    output[candidates[0]].pop()
    updateCounts()
  }
  return output
}

function compactData(tool, data, maxBytes) {
  if (!data || typeof data !== 'object') return data
  if (tool === 'get_portfolio' && data.account && data.stats) return compactPortfolio(data, maxBytes)
  if (tool === 'get_market_series' && Array.isArray(data.points) && data.points.length > 24) {
    const points = Array.from({ length: 24 }, (_, i) => data.points[Math.round(i * (data.points.length - 1) / 23)])
    return { ...data, points, sourcePointCount: data.points.length, returnedPointCount: points.length, pointsSampled: true }
  }
  return data
}

function resultText(value, maxBytes) {
  const limit = Math.min(5500, Number.isFinite(maxBytes) ? Math.floor(maxBytes) : 5500)
  let result = JSON.stringify(value)
  if (Buffer.byteLength(result) <= limit) return result
  // Keep the mutation's receipt fields and outcome. Extra data is a clearly
  // labeled preview rather than an oversized or invalid Neuralese payload.
  const data = value.data
  const receipt = data && !Array.isArray(data) && typeof data === 'object'
    ? Object.fromEntries(['id', 'status', 'symbol', 'side', 'quantity', 'price', 'total', 'executionEnabled', 'executedOrders']
      .filter(key => ['number', 'string', 'boolean'].includes(typeof data[key])).map(key => [key, data[key]])) : {}
  if (data?.run?.id !== undefined) receipt.runId = data.run.id
  const short = { ...value, data: receipt, truncated: true, dataBytes: Buffer.byteLength(JSON.stringify(data ?? null)),
    note: 'Large tool data was shortened for this response; only the receipt and a preview are included.', dataPreview: '' }
  const room = Math.max(0, limit - Buffer.byteLength(JSON.stringify(short)) - 32)
  short.dataPreview = [...JSON.stringify(data ?? null)].slice(0, Math.floor(room / 4)).join('')
  result = JSON.stringify(short)
  if (Buffer.byteLength(result) > limit) throw Error('Stock result cannot fit the tool response budget; inspect the paper dashboard before retrying any mutation.')
  return result
}

/** Native Nori family: definitions, call(name,args,options), close(). */
export function createStockTools({ environment = process.env, fetcher = globalThis.fetch, signal, timeoutMs = 15000 } = {}) {
  const controller = new AbortController()
  const mode = environment.NORI_STOCK_MODE || 'monitor'
  const secret = String(environment.NORI_STOCK_TOKEN || '').trim()
  const definitions = DEFINITIONS.filter(item => mode === 'paper' || item.function.name !== 'stock_place_paper_trade')
    .map(item => structuredClone(item))
  if (mode !== 'paper') definitions.find(item => item.function.name === 'stock_run_monitor_cycle').function.parameters.properties.execute.enum = [false]
  const byName = new Map(DEFINITIONS.map(item => [item.function.name, item]))
  let base, configProblem
  try {
    base = endpoint(environment.NORI_STOCK_URL)
    if (!['monitor', 'paper'].includes(mode)) throw Error('NORI_STOCK_MODE must be monitor or paper.')
    if (secret.length < 32) throw Error('Nori stock tools need a server-issued scoped token in NORI_STOCK_TOKEN (at least 32 characters).')
    if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 60000) throw Error('Invalid stock-service timeout.')
  } catch (error) { configProblem = error.message }

  const pack = (name, fields, maxBytes) => resultText({ tool: name, context: CONTEXT, ...fields }, maxBytes)
  return {
    stockTools: true,
    get definitions() { return structuredClone(definitions) },
    async call(name, rawArgs = {}, options = {}) {
      signal?.throwIfAborted()
      controller.signal.throwIfAborted()
      options.signal?.throwIfAborted()
      if (Number.isFinite(options.maxBytes) && options.maxBytes < 1024) throw Error('Insufficient stock-result budget; no request was sent.')
      const definition = byName.get(name)
      if (!definition) throw Error('Unknown Nori stock tool; no request was sent.')
      const args = checkedArgs(definition, rawArgs)
      const tool = name.slice(PREFIX.length)
      if (mode !== 'paper' && (tool === 'place_paper_trade' || tool === 'run_monitor_cycle' && args.execute === true)) {
        return pack(name, { ok: false, outcome: 'not_sent', error: 'Nori is in monitoring mode. Paper-order execution is disabled by host configuration.' }, options.maxBytes)
      }
      if (configProblem) return pack(name, { ok: false, outcome: 'not_sent', error: configProblem }, options.maxBytes)
      if (tool === 'run_monitor_cycle') Object.assign(args, { execute: args.execute === true, trigger: 'nori' })
      const requestId = randomUUID()
      const mutates = MUTATIONS.has(tool)
      const signals = [controller.signal, AbortSignal.timeout(timeoutMs), signal, options.signal].filter(Boolean)
      const boundedSignal = AbortSignal.any(signals)
      let started = false
      try {
        boundedSignal.throwIfAborted()
        started = true
        const response = await fetcher(`${base}/api/agent/tool`, { method: 'POST', redirect: 'error', signal: boundedSignal,
          headers: { 'content-type': 'application/json', authorization: `Bearer ${secret}`, 'x-nori-request-id': requestId },
          body: JSON.stringify({ tool, args, request_id: requestId }) })
        const receipt = await boundedBody(response)
        if (!receipt || typeof receipt !== 'object' || Array.isArray(receipt) || typeof receipt.ok !== 'boolean') throw Error('Malformed stock-service response.')
        const sourceMatches = receipt.tool === tool && Object.entries(CONTEXT).every(([key, value]) => receipt.context?.[key] === value)
        if (!response.ok || !receipt.ok) {
          const uncertain = mutates && response.status >= 500
          return pack(name, { ok: false, outcome: uncertain ? 'unknown' : 'rejected', httpStatus: response.status,
            ...(sourceMatches && receipt.data !== undefined ? { data: compactData(tool, redact(receipt.data, secret), options.maxBytes) } : {}),
            error: uncertain ? 'The service failed after a mutation was submitted. Check the paper account, alerts or run history before retrying.'
              : String(redact(receipt.error || 'Stock service rejected the request.', secret)).slice(0, 400),
          }, options.maxBytes)
        }
        if (!sourceMatches) throw Error('Stock service identity or data-mode check failed.')
        return pack(name, { ok: true, outcome: 'confirmed', data: compactData(tool, redact(receipt.data, secret), options.maxBytes) }, options.maxBytes)
      } catch (error) {
        const uncertain = mutates && started
        // Cancellation does not roll back an already submitted server request.
        // Do not replay it, even if the client no longer has a response.
        return pack(name, { ok: false, outcome: uncertain ? 'unknown' : 'unavailable',
          error: uncertain ? 'The mutation response could not be confirmed. Check the paper account, alerts or run history before retrying; no automatic retry ran.'
            : boundedSignal.aborted ? 'Stock request was canceled or timed out; no result was confirmed.' : 'Stock service did not return a valid response; no result was confirmed.',
        }, options.maxBytes)
      }
    },
    close() { controller.abort() },
  }
}

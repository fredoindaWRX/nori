// Offline arithmetic for the standard simulated $10,000 Challenge.
// Only explicit, current-turn figures count. Never load or infer account data.
const START = 1_000_000 // USD cents
const TARGET = 100_000
const OVERALL_FLOOR = 940_000
const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })
const usd = cents => dollars.format(cents / 100)

const HELP = [
  'Pivex $10,000 Challenge · manual check',
  'Enter the closed balance from your dashboard. Add the other figures you know.',
  'Example only',
  'Pivex balance 10420 equity 10380 reset 10400 days 3 best day 220 best trade 160 open 1',
  'Reset means equity at 00:00 UTC. Use “daily floor” or “overall floor” for dashboard limits.',
  'I calculate progress only. I cannot see this account or place trades. Keep sign-in details private.',
].join('\n')

const prefix = /^(?:(?:hey\s+)?nori[\s,!]+)?(?:check\s+(?:my\s+)?)?pivex\b(?:\s+challenge\b)?[\s,:]*/i
const field = /^(best\s+(?:day|trade)|daily\s+floor|overall\s+floor|balance|equity|reset|days|open)\b(?:\s*[:=]\s*|\s+)(-?\$?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?)(?=$|\s|,\s+[a-z])/i

function parseSnapshot(body) {
  const values = new Map()
  let rest = body
  while (rest) {
    const match = field.exec(rest)
    if (!match) return null
    const key = match[1].toLowerCase().replace(/\s+/g, ' ')
    const amount = match[2]
    if (values.has(key)) return null
    const count = key === 'days' || key === 'open'
    if (count && !/^\d+$/.test(amount)) return null
    if (amount.startsWith('-') && key !== 'balance' && key !== 'equity') return null
    const [whole, fraction = ''] = amount.replace(/[-$,]/g, '').split('.')
    const value = count ? Number(whole) : Number(whole + fraction.padEnd(2, '0'))
    // Leave ample integer precision for the percentage calculations.
    if (!Number.isSafeInteger(value) || value > (count ? 1_000_000 : 100_000_000_000)) return null
    if ((key === 'reset' || key.endsWith('floor')) && !value) return null
    values.set(key, amount.startsWith('-') && value ? -value : value)
    rest = rest.slice(match[0].length).replace(/^,?\s+/, '')
  }
  return Object.fromEntries(values)
}

function floorLine(name, floor, equity, source) {
  if (floor == null) return name + ' floor unknown. Add daily floor or reset equity.'
  const label = name + ' floor ' + usd(floor) + ' (' + source + ')'
  if (equity == null) return label + ' · add current equity to check'
  const gap = equity - floor
  if (gap <= 0) return 'ALERT · ' + label + (gap === 0 ? ' · at the limit' : ' · ' + usd(-gap) + ' below')
  return label + ' · ' + usd(gap) + ' above'
}

function consistencyLine(label, amount, profit) {
  if (amount == null) return label + ' unknown'
  if (profit <= 0) return label + ' · needs positive net profit'
  const comparison = 2 * amount - profit
  const status = comparison > 0 ? 'over 50%' : comparison === 0 ? 'exactly 50%' : 'under 50%'
  return label + ' ' + usd(amount) + ' · ' + status + ' of net profit' +
    (comparison === 0 ? ' · verify with Pivex' : '')
}

export function pivexAnswer(text) {
  if (typeof text !== 'string') return null
  const input = text.trim()
  const start = prefix.exec(input)
  if (!start) return null
  const body = input.slice(start[0].length).replace(/[.?]$/, '').trim()
  if (!body || /^(?:help|status|progress|rules)$/i.test(body)) return HELP
  const s = body.length <= 512 ? parseSnapshot(body) : null
  if (!s || s.balance == null) {
    return 'No calculation. Use each label once, whole counts and USD amounts with up to two decimals.\n' + HELP
  }
  const profit = s.balance - START
  const remaining = TARGET - profit
  const daily = s['daily floor'] ?? (s.reset == null ? null : Math.ceil(s.reset * 96 / 100))
  const overall = s['overall floor'] ?? OVERALL_FLOOR
  return [
    'Closed balance ' + usd(s.balance) + ' · net ' + usd(profit),
    remaining > 0 ? usd(remaining) + ' left to reach $11,000' : '$11,000 balance target reached',
    'Equity ' + (s.equity == null ? 'unknown' : usd(s.equity)),
    floorLine('Daily', daily, s.equity, s['daily floor'] != null ? 'dashboard' : 'estimate from 00:00 UTC'),
    floorLine('Overall', overall, s.equity, s['overall floor'] != null ? 'dashboard' : 'standard'),
    (s.days == null ? 'Trading days unknown' : 'Trading days ' + s.days) + ' · minimum 5',
    (s.open == null ? 'Open positions unknown' : 'Open positions ' + s.open) + ' · must be zero',
    consistencyLine('Best day', s['best day'], profit),
    consistencyLine('Best trade', s['best trade'], profit),
    'The FAQ checks the best day and the terms name the best trade. This snapshot cannot rule out earlier breaches. Pivex decides eligibility.',
  ].join('\n')
}

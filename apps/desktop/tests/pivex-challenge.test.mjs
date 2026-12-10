import test from 'node:test'
import assert from 'node:assert/strict'
import { pivexAnswer } from '../bridge/pivex-challenge.mjs'
import { nativeDesktopModuleFiles } from '../scripts/native-payload-plan.mjs'

test('only explicit commands match and help does not imply an account connection', () => {
  for (const text of [null, 'Explain Pivex', 'PivexPro balance 10000', 'buy a stock', 'A\nPivex balance 11000']) {
    assert.equal(pivexAnswer(text), null)
  }
  assert.match(pivexAnswer('Hey Nori, check my Pivex challenge?'), /Example only/)
  assert.match(pivexAnswer('Pivex help'), /cannot see this account/)
})

test('closed balance controls the target even when open profit puts equity above it', () => {
  const result = pivexAnswer('Pivex balance $10,999.99, equity $11,200.23 open 1')
  assert.match(result, /net \$999\.99/)
  assert.match(result, /\$0\.01 left/)
  assert.match(result, /Open positions 1 · must be zero/)
  assert.doesNotMatch(result, /target reached/)
})

test('daily floor uses reset equity and rounds fractional cents conservatively', () => {
  const result = pivexAnswer('Pivex balance 10420 equity 10380 reset 10400.01')
  assert.match(result, /Daily floor \$9,984\.01 \(estimate from 00:00 UTC\) · \$395\.99 above/)
  assert.match(result, /Overall floor \$9,400\.00 \(standard\) · \$980\.00 above/)
})

test('explicit floors take priority and alert on touch and breach', () => {
  const result = pivexAnswer('Pivex balance 11000 reset 10000 daily floor 9500 overall floor 9401 equity 9401')
  assert.match(result, /ALERT · Daily floor \$9,500\.00 \(dashboard\) · \$99\.00 below/)
  assert.match(result, /ALERT · Overall floor \$9,401\.00 \(dashboard\) · at the limit/)
})

test('a target balance does not certify the challenge or hide other conditions', () => {
  const result = pivexAnswer('Nori, Pivex challenge balance: 11000 days 3 open 2 best day 600 best trade 499.99')
  assert.match(result, /target reached/)
  assert.match(result, /Trading days 3 · minimum 5/)
  assert.match(result, /Open positions 2 · must be zero/)
  assert.match(result, /Best day \$600\.00 · over 50%/)
  assert.match(result, /Best trade \$499\.99 · under 50%/)
  assert.doesNotMatch(result, /\b(passed|qualified|funded|safe)\b/i)
})

test('50 percent and values one cent away are distinct', () => {
  const result = pivexAnswer('Pivex balance 11000 best trade 500 best day 500.01 days 5 open 0')
  assert.match(result, /Best trade \$500\.00 · exactly 50% of net profit · verify/)
  assert.match(result, /Best day \$500\.01 · over 50%/)
  assert.match(result, /Open positions 0 · must be zero/)
})

test('zero, negative and missing figures cannot imply eligibility', () => {
  const result = pivexAnswer('Pivex balance 10000 best day 0')
  assert.match(result, /\$1,000\.00 left/)
  assert.match(result, /Best day · needs positive net profit/)
  for (const label of ['Equity', 'Daily floor', 'Trading days', 'Open positions', 'Best trade']) {
    assert.ok(result.includes(label + ' unknown'))
  }
  const deficit = pivexAnswer('Pivex balance 9800.10 equity -50 best trade 80')
  assert.match(deficit, /\$1,199\.90 left/)
  assert.match(deficit, /\$9,450\.00 below/)
  assert.match(deficit, /Best trade · needs positive net profit/)
})

test('invalid or mixed requests are rejected in full without echoing private text', () => {
  for (const body of ['equity 11000', 'balance 10k', 'balance 10,00', 'balance 1.002', 'balance 1e4',
    'balance 12000 balance 10000', 'balance 10000 days 1.5', 'balance 10000 open -1', 'balance 10000 reset 0',
    'balance 10500 daily floor 0', 'balance 50000 buy crypto', 'balance 10000 secret ABC123',
    'login ABC123', 'buy $20 now', 'balance ' + '9'.repeat(5000)]) {
    const reply = pivexAnswer('Pivex ' + body)
    assert.match(reply, /^No calculation/)
    assert.doesNotMatch(reply, /ABC123|Closed balance |ALERT/)
  }
})

test('native packaging includes the calculator exactly once', () => {
  assert.equal(nativeDesktopModuleFiles.filter(path => path === 'apps/desktop/bridge/pivex-challenge.mjs').length, 1)
})

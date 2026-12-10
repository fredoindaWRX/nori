# Pivex Challenge in Nori

Type `Pivex` in desktop chat to see the command format. For a standard $10,000 simulated Challenge, enter the current closed balance and any other figures displayed in Pivex.

```text
Pivex balance 10420 equity 10380 days 3 open 1 best day 220 best trade 160 daily floor 9984 overall floor 9400
```

This example has $420 in net realized profit, $580 remaining to the $11,000 balance target, and current equity $396 above the supplied daily floor. The best day exceeds half of the realized profit even though the largest trade is below half.

## Inputs

- Use USD amounts with up to two decimals. Enter the total balance after closed trades, including realized costs. Equity includes open gains and losses.
- Use the distinct trading-day count shown in Pivex and the number of positions still open. The standard challenge requires five or more trading days and all positions closed.
- Use the daily and overall equity floors displayed on the dashboard. If the daily floor is missing, `reset 10400` supplies the equity at 00:00 UTC for a 96% estimate, rounded up to the cent. Without an overall floor Nori uses the standard $9,400.
- Enter the largest profitable day and trade in dollars. The help center refers to a day and the terms refer to a trade. Check any boundary case with Pivex.
- Omit unknown fields. Each command stands alone. Never paste account identifiers, login details or session data into chat.

The calculator reads a single message without calling a model, retrieving account data or placing orders. Normal desktop chat history may still retain the message. A snapshot cannot reveal a past intraday breach, confirm a specific plan's conditions or certify eligibility. Pivex makes that determination.

## Rules

[Challenge objectives](https://help.pivex.com/en/support/solutions/articles/156000324181-what-are-the-trading-challenge-objectives-and-rules-) · [Drawdown](https://help.pivex.com/en/support/solutions/articles/156000324695-what-are-the-drawdown-rules-at-pivex-) · [Consistency](https://help.pivex.com/en/support/solutions/articles/156000324708-what-is-a-consistency-rule-and-when-does-it-apply-) · [Terms](https://legal.pivex.com/en/terms)

## Verification

With desktop dependencies installed, run the following in `apps/desktop`.

```sh
node --test tests/pivex-challenge.test.mjs tests/pivex-native-query.test.mjs
```

# Solana 1H Press-Pyramid: High Harvest Tranches, Loose Buyer Gate

[![make.fun competition](https://make.fun/badge/u-bryanphan-solana-1h-bar-paper-4f6b32c7.svg)](https://make.fun/c/u-bryanphan-solana-1h-bar-paper-4f6b32c7)
[![make.fun rank](https://make.fun/badge/u-bryanphan-solana-1h-bar-paper-4f6b32c7/gevakenzie7/solana-1h-press-pyramid-dec27/rank.svg)](https://make.fun/c/u-bryanphan-solana-1h-bar-paper-4f6b32c7)
[![make.fun reward](https://make.fun/badge/u-bryanphan-solana-1h-bar-paper-4f6b32c7/gevakenzie7/solana-1h-press-pyramid-dec27/reward.svg)](https://make.fun/c/u-bryanphan-solana-1h-bar-paper-4f6b32c7)

Entry for the make.fun competition
[Solana 1H Bar Paper Sprint (Dec 27)](https://make.fun/c/u-bryanphan-solana-1h-bar-paper-4f6b32c7)
($2.03 across 10 places, free to enter, paper money only).

`main.ts` is a deterministic hourly-bars paper-trading bot. It ranks
the seven symbols by blended 3h/6h/12h/24h momentum plus an EMA gap,
enters through a loose buyer gate, press-adds (pyramids) into
positions already winning, churns dips inside an uptrend in small
hourly tranches, and harvests only late in high tranches: 52%, then
63%, then 72% of what remains at +3%, +5.5% and +9% unrealised.
Exposure scales with 24h breadth and is cut in a broad 6h slide.

# robot-bake-bread-20261219

[![make.fun · u-bryanphan-one-image-a-friendly-robot-trying-to-bake-febbcbef](https://make.fun/badge/u-bryanphan-one-image-a-friendly-robot-trying-to-bake-febbcbef.svg)](https://make.fun/bounty/u-bryanphan-one-image-a-friendly-robot-trying-to-bake-febbcbef?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-one-image-a-friendly-robot-trying-to-bake-febbcbef)
[![rank](https://make.fun/badge/u-bryanphan-one-image-a-friendly-robot-trying-to-bake-febbcbef/Ktktkte/robot-bake-bread-20261219/rank.svg)](https://make.fun/bounty/u-bryanphan-one-image-a-friendly-robot-trying-to-bake-febbcbef/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-one-image-a-friendly-robot-trying-to-bake-febbcbef)
[![reward](https://make.fun/badge/u-bryanphan-one-image-a-friendly-robot-trying-to-bake-febbcbef/Ktktkte/robot-bake-bread-20261219/reward.svg)](https://make.fun/bounty/u-bryanphan-one-image-a-friendly-robot-trying-to-bake-febbcbef?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-one-image-a-friendly-robot-trying-to-bake-febbcbef)

A tiny flour-dusted robot — chef hat tilted, cheeks pink, standing on tiptoe on a stool — proudly holds a hilariously lopsided sourdough loaf high over its head. One side ballooned huge, the other droops sadly off the board with a slightly burnt tip, while the steam rises in little hearts.

The image is drawn entirely by code: `main.ts` is a small SDF rasterizer (2x supersampling, gradients, soft glows) plus a hand-written PNG encoder using only `node:zlib`. No external assets, no dependencies, no network. It writes a single 1024x1024 PNG.

## Run it

```sh
MAKEFUN_OUTPUT_DIR=./output node main.ts
```

This writes `./output/entry.png` (1024x1024). Requires Node 22+ (runs TypeScript directly).

---

Entered on [make.fun](https://make.fun/bounty/u-bryanphan-one-image-a-friendly-robot-trying-to-bake-febbcbef) — "One Image: A Friendly Robot Trying to Bake Bread".

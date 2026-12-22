# Design language: a night control desk

One engineer glances at this many times a day. It must answer "what needs me?" at once, then get out of the way.

## Colour

- Ink-blue surfaces in four steps (`--bg` to `--surface-3`); depth comes from the step and a hairline, shadow only on overlays.
- One accent (`--accent`): the selected thing, links and the single primary action.
- Status (`--live`, `--waiting`, `--failed`) is reserved and always paired with a word.
- `--product-1..8` identify products, in fixed order, on marks only (dot, edge, stripe), never as text.
  Validated for dark surfaces and colour-vision separation; the product name always sits beside the mark.

## Type

- Geist (UI) and Geist Mono (keys, numbers, labels), self-hosted variable fonts.
- Scale: xs 12, sm 13, md 15, lg 19, xl 24. Weights 400, 500, 640.
- Section labels: mono, uppercase, tracked. Numbers: tabular.

## Layout

- 4 px spacing scale. Radius: 6 controls, 10 cards, 16 sheets.
- Panels dock on the selected node's side; under 700 px they are a bottom sheet.
- Facts are ruled rows, not boxes. Cards only for things you can open or messages.
- Targets 34 px, 44 px on phone.
- The mark is `src/logo.svg`, the only copy: the bar shows it and `web/icons.mjs` draws the tab icons from it at build.
  Circles only. It carries no name, because the name is a setting.
- Bars are 36 px, one line. Text only for what needs action; the rest are icons with a tooltip (`bar/`).
  A problem adds a `!` mark to its icon, never colour alone. On touch the hit area reaches past the bar,
  and holding a button shows its words. A phone's top bar is too narrow for 44 px each: buttons keep it longest,
  icons that only inform go down to 24.

## Actions

- At most one filled button per panel: the thing most likely wanted now.
- Buttons say what happens. After a click: sending, then sent or failed with Retry. Never "done" before the data says so.

## Motion

- 150 to 300 ms. Tokens: `--duration-*`, `--ease-*`, and `motion.ts` springs for motion/react.
- The app's single `MotionConfig` sets the spring and `reducedMotion="user"`; CSS has its own reduced-motion rule.
- Meaning only: panel slides from the node's side, content rises on change, sent confirms, failure nudges,
  replies slide in, status colour eases.
- Looping only for live work (the hub, the logo's node, live lamps, a send in flight).
- `prefers-reduced-motion` turns it all off.

## States

- Loading, empty and error use `PageState` or `.empty`: say what happened and what to do next.

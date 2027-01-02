---
covers:
  - src/app/globals.css
  - src/components/ui/**
  - src/components/research-ui.module.css
---

# Pragma Research design system

How every screen should look, read and move. The source of truth for values is code: tokens in
[`src/app/globals.css`](src/app/globals.css), chart colours in [`src/components/ui/palette.ts`](src/components/ui/palette.ts),
shared pieces in [`src/components/ui/`](src/components/ui/) and page classes in
[`src/components/research-ui.module.css`](src/components/research-ui.module.css). This document explains them and how to
use them. If the two disagree, fix whichever is wrong in the same change.

The look is the "consumer remaster" (chosen November 2026, PR 147): friendly but professional, numbers first. In January 2027 the
design moved to fewer boxes, one type scale and flat cards.

## The feel

- **Calm paper, white cards, one accent.** A plain warm cream page; content sits on flat white cards with 16px corners, a
  hairline border and almost no shadow. Navy is the only accent. Everything else is warm grey.
- **Few boxes.** One card per topic. Inside a card, separate things with space or a hairline, never with another filled or
  bordered box. Figures that belong together share one card (the three cases, a header's stats).
- **Numbers first.** Lead with the figure that matters (value per share, price, grade), big, in the display face, with
  the evidence below it.
- **No explanatory captions.** No subtitle under a page title, no hint that restates a heading, no line saying how a
  control or chart works. Keep a note only when leaving it out would mislead or cost the reader something: a cost, a
  consequence, a limitation, a unit, or an input format. Then it is one short phrase, not a sentence or two.
- **Colour means something.** Green, red and amber mean good, bad and caution, and appear only on small numbers, status
  dots and thin rules. Never as a fill, a background or a decoration. One exception: the valuation bar fills the stretch
  between price and value green (cheap) or red (expensive).
- **Plain words.** Sentence case everywhere, short headings, no uppercase eyebrows, no jargon in labels. A missing value
  is an em dash (—) and the reason sits nearby.
- **Physical, quick motion.** Things that move use one gentle spring; presses squeeze slightly; nothing moves for show.

## Colour

Use the CSS variables; never a raw hex in a page or component (a test enforces this for the Quant UI). SVG and chart
code that can't read variables uses `C` and `SERIES` from `palette.ts`, kept in step with the tokens.

| Role | Token | Use |
| --- | --- | --- |
| Page | `--page` | The body background, plain |
| Surface | `--tile` | Cards, popovers, the selected pill, inputs on focus |
| Soft surface | `--soft` | Resting search fields, tags, quiet panels |
| Hover / track | `--hover` | Row hover, the track behind pill bars |
| Lines | `--line`, `--line-soft`, `--line-strong` | Borders; soft for dividers inside cards, strong for secondary buttons |
| Text | `--ink`, `--ink-2`, `--ink-3`, `--ink-4` | Body, secondary, meta and captions, disabled and icons |
| Accent | `--navy`, `--navy-hover`, `--navy-3`, `--navy-2`, `--navy-soft` | Primary actions, selected text, links; `--navy-soft` for grade chips and table heads |
| Brand | `--sage` | The logo mark only |
| Status | `--positive`, `--critical`, `--caution` (dots, bars), `--caution-ink` (text) | Small numbers and dots only |

Charts: navy first, then `navy3`, `ink3`, `navy2`, `ink4` (`SERIES`). Never a status colour for a series. Lines sharing one
`LineChart` use `LINES` (navy, mid blue, greys), which stay apart at 2px. Axis values are round (`niceTicks`), except on the
Quant charts, which label the data's own high and low; dates are words (`axisDay`, "31 Dec 2025"), both in `src/lib/ui/chart-math.ts`.

### Quant colour

The Quant page uses colour more freely, because colour is the fastest way to read a grade or a scenario.

- **Grades:** five tones by letter, A green, B lime, C amber, D orange-red, F red (`gradeTone` in
  `src/components/quant/tones.ts`). Set `data-grade` on an element and use `var(--g-bg)` and `var(--g-ink)`: a tint
  behind, the strong colour on the letter. Used for the rail's grade block and the finder's grade pills. The page shows one grade, PQ-Grade.
- **Scenarios:** bear red (`--case-bear`), base slate navy (`--case-base`), bull green (`--case-bull`), everywhere a
  case appears: the scenario tiles, the chart's path and band edges, and the table's row dots. Set `data-case` to get
  `--case-color` and `--case-tint`.
- **Scenario tiles:** the three cases share one card with hairlines between them. Each shows the value a share, the gap to
  today's price and a meter from today's price to the case value. Growth and exit multiple sit in the Scenarios table and
  the Exit multiples card. The picked case has a soft fill and a case-coloured edge. "Adjust growth" is the card's last row.
- **Summary rail:** a 300px card on the left of every Quant tab, full width on small screens. Logo, name with ticker and
  industry; price with its three-month move; sparkline; one verdict block (PQ Grade letter and label, then the PulseScore
  gauge) tinted by grade; trend, stage, RS rating and confidence as a 2×2 stat grid; research status and the button under a
  rule. Once it stacks above the tabs (860px and under) it shows the name,
  price and grade, and "More" opens the rest. This is the one place that keeps filled boxes inside a card, because it's the at-a-glance summary. Beside the
  tabs it stays in view while the page scrolls; on a short window it sticks by its foot, so the button stays reachable.
- **Context line:** each tab's source (how the company is valued, or the price data) is one plain line, not a card.
- **How it was built:** workshop variant H3 (`prototype/workshop/how-it-was-built.html`). The metric weights lead as
  one navy-step bar with a key, then Inputs, Assumptions and Caveats are drawers with counts (Inputs open by default).
  Missing line items are struck-through red chips; engine flags are amber callouts; notes are plain lines.
- **Chart footers:** a chart card ends with its settings as small stats (the value path: discount rate, terminal
  growth, horizon), not a paragraph. Add a line only when the chart would be misread without it ("Before discounting").
- **Exit multiples:** the card always shows the three exits the scenarios use, as case-coloured columns with bars;
  the multiple's own history chart sits under them only when there are two or more years, otherwise one quiet line
  says why.
- **Trend tab:** the same system as Value. Three signal tiles (trend template, Weinstein stage, RS rating) share one card:
  coloured name, big figure, meter, then the detail in plain view. Nothing is shown only on hover. Conditions are a plain
  list in up to three columns with a ✓ or × mark; the 52-week position is a range bar with today's price as a dot.
- **Signals:** the PulseScore gauge runs red (overvalued) to green (undervalued);
  unmet trend conditions are red, met ones green; returns and "vs price" figures are green or red.

## Type

| Use | Face | Size and weight |
| --- | --- | --- |
| Page title (`ui.heading h1`, Home greeting) | Plus Jakarta Sans (`--font-display`) | 28px (32px in a hero), 700, letter-spacing −0.03em |
| Section title ("Your research") | Plus Jakarta Sans | 20px, 700 |
| Card title (`Card` `h2`) | Inter | 14px, 600 |
| Big number (`BigNumber`) | Plus Jakarta Sans | 40px (32px on phones), 700, −0.03em |
| Body | Inter (`--font-sans`) | 13px base, 14 to 15px for lead text, line-height 1.5 to 1.65 |
| Meta, captions | Inter | 12 to 13px, `--ink-3` or `--ink-2` |

Figures are tabular everywhere (`tnum`). Don't introduce another face or a weight under 400.
Sizes come from one scale: 10 (chart marks only), 11, 12, 13, 14, 15, 16, 18, 20, 24, 28, 32 and 40px. No half pixels.

## Shape, depth and space

- Radii: cards `--radius-card` (16px), controls and logo tiles `--radius-control` (10px), small marks `--radius-small`
  (6px), pills and buttons `--radius-pill`. No other value for a box.
- Shadows: `--shadow-card` (barely visible) for resting cards, `--shadow-pop` for popovers and lifted cards. Buttons have
  none. Cards carry a 1px `--line` border.
- **Columns open the same way.** In a multi-column layout every column starts with the same kind of element: a
  section heading (20px display, 28px row, optional text link on the right) outside the cards, then the cards. Never
  start one column with a bare heading and the next with a card; their tops won't line up (Home's "Your research" and
  "Waiting on you").
- Page: `ui.page`, 1360px wide with 24px gutters. Card padding 22px; 16px between cards, 20 to 28px between
  sections. Everything inside a card starts at its title's left edge (22px, 16px on phones), and
  section headings start at the cards' edge. Tables line up on the same edges: names left, figures right. Phones: 16px padding,
  stacked columns, no horizontal page scroll.
- **Shell.** One top bar: logo, the sliding pill nav, search and "Start research". The nav moves to its own row below
  1080px and scrolls sideways on phones.

## Components

Reach for these before writing new CSS.

| Need | Use |
| --- | --- |
| A panel | `Card` (title, action, `flush` for rows and tables) |
| A status | `Tag` with a tone (`waiting`, `good`, `bad`): colour on the dot only |
| A choice of 2 to 5 views | `Segmented` (sliding pill, see Motion); links work too |
| The headline figure | `BigNumber` |
| Main action | `ui.primary` (navy pill, 38px); one per area |
| Other actions | `ui.secondary` (white pill, strong border) or `ui.textLink` (navy text) |
| A list inside a card | `ui.row`, `ui.rowTitle`, `ui.rowMeta` |
| Company identity | `CompanyLogo`: a real logo stands alone, with no tile or border, sized by its shape so every logo covers the same area (a square mark gets 70% of the box, a wordmark runs wider and shorter; `logo-box.ts`) in a 48px box on cards, 64px in a hero; without one, a ticker or initials monogram on a soft navy tile |
| Price against value | `MiniRuler`: one even 8px track, the price-to-value gap green or red, price as a dark tick, worth as a navy dot, worst and best case at the ends |
| A list of companies | `AssetLines` with `AssetLine` (Home and Research): one aligned row each on desktop, stacked on phones |
| An asset without a valuation | `AssetLine` and `AssetCard` show "Open page" and, unless a run is under way, "Start research" or "Refresh research", never a dead-end sentence. An asset can come from a search or a Quant look-up, not only from a run |
| Something most readers can skip | `Fold` (title only; a `hint` is for a count or a period) |
| A plain collapsible (`<details>`) | `data-chevron` on it: the one shared arrow, in `globals.css`; never the browser's triangle or Show/Hide words |
| A side drawer or dialog | 18px display title; 34px round close button with an 18px `X`; `--radius-card` on the inner corners, square on phones |
| A grade | A `--navy-soft` pill with a small label and the letter (see the Quant finder) |

Search fields are pills: a `--soft` resting fill, white with a navy ring (`0 0 0 4px var(--navy-soft)`) on focus, a
leading search icon, and a results popover of 48px rows with a logo or monogram, the name, and the ticker right-aligned.
Keyboard: arrows move, Enter opens, Escape closes; `/` focuses the page's main search.

Empty, loading and error states are sentences, not icons: "Nothing checked yet." Errors say what failed and offer "Try again".

Loading (workshop `prototype/workshop/quant-intl-round`, L1) uses `src/components/ui/loading.tsx`: `PageLoading` shows a
skeleton shaped like the page being loaded (`cards`, `list`, `detail`, `report`, `quant`, `panel`) after 300 ms, so
fast loads don't flash; `InlineLoading` is a few skeleton lines inside a card; slow work (a first Quant look-up) floats a
`StepProgress` card over the skeleton, whose steps follow typical timings and whose last step stays current until the
result arrives. Each is a `role="status"` region with a plain sentence for screen readers; the shimmer is the one
looping animation and stops under reduced motion. Never a bare "Loading…" line.

### Kit (`src/components/kit/kit.tsx`)

Shared by Quality, Timing, Calculator, Screener, Markets and Portfolio: `PageHead`, `Answer` (the verdict in one sentence), `Score`, `Stats`, `Checks`, `SourceNote` (where the numbers came from, and why not a filing), `DataTable`, `Slider`, `ShareBars` and `LineChart`. On phones `DataTable` moves the columns named in `phoneFirst` next to the first one (worth and gain for holdings); the rest still scroll. A long comparison uses `groupRow` headings and `pinned` to keep the names in view. `Segmented` scrolls sideways when its options don't fit. The template is `prototype/workshop/finance-port/index.html`.

## Financials

Workshop `prototype/workshop/financials-charts.html`: chart builder C2, table T3.

- **Chart card:** name, then "show as" (Separate, Stacked, One total), Values or YoY %, Clear and "Save as bundle". Under
  it a command bar, a pill search field like the finder: type a line item, ratio or bundle and press Enter; bundles come
  first; each result shows its latest value; `/` focuses it. The chart sits right under it, and under the chart a small
  legend table, not pills: one row per series with its colour, name, latest value, an 8-period trend line, change on a
  year earlier (green or red; points for ratios), Bar/Line and remove. Under the table, plain text links: Sum into one
  line, Bundles, Suggested. The card ends in a footer: the first series' latest value and its change on a year earlier.
- **Bundles:** a named set of line items shown together ("Revenue, cash flow and expenses"). It stores line items,
  never numbers, so it fills in for any company. Saved bundles are text links under the legend table, and the
  search finds them. "Sum into one line" adds (or subtracts) lines into one named total; its legend row has "Split".
- **Statement tables:** read top-down. Each total sits above the lines that add up to it, indented 20px a level with a
  fold arrow (revenue first, then its breakdown; "Fold to main totals" collapses to the top level). Clicking anywhere on
  a row adds it to the chart or takes it off; a number opens its sources. The unit once in the head, one decimal in
  millions, headline lines (revenue, net interest income, net income) on a `--navy-soft` band, ratios as small grey
  rows under their line, the latest period faintly tinted. Under each value, its change on the same period a year
  earlier in green or red (for parts of an expense total, up is red). Rows with nothing in the window are hidden behind a
  "Show N lines" link. A missing value is an em dash. Lines filed without a label show their XBRL tag as plain words
  (`lineName`), and names wrap to two lines at most with the full name on hover.

## Motion

Tokens (in `:root`): `--ease-spring` for anything that moves, `--ease-out` for fades and colour, `--dur-fast` (120ms,
colour), `--dur-base` (200ms, lift and press), `--dur-slide` (380ms, sliding selector), `--press-scale` (.96).

- **Buttons.** Primary buttons lift 1px on hover; primary and secondary buttons scale to
  `--press-scale` while pressed (80ms in, spring back). Pills and result rows squeeze the same way.
- **Cards that are links** lift 3px on hover with `--shadow-pop` and press to .98 to .985.
- **Popovers** enter with a short scale-and-fade (`finder-pop`: 6px down, .98 to 1).
- **Sliding selector.** Pill bars (the main nav, `Segmented`, the financials toggles) use one white pill that glides to the
  selected item on the spring. On phones the main nav scrolls so the current page is in view. A faint ghost pill follows the pointer across the other items. Press and drag moves the
  pill with the pointer; releasing selects the item under it, as on iOS. Escape cancels a drag. Wire a bar with
  `useSlidingIndicator` and `<SlideLayers />`, or `<SlideGroup>` for plain markup
  ([`src/components/ui/sliding.tsx`](src/components/ui/sliding.tsx)); the CSS is under "Sliding selector" in
  `globals.css`. Items stay real buttons or links: a drag ends in an ordinary click, so keyboard and aria state are
  unchanged. Bars that scroll sideways on phones (the main nav) pass `dragTouch: false` (`scroll` on `SlideGroup`), so a
  swipe still scrolls.
- **Reduced motion.** Every transition and animation sits in `@media (prefers-reduced-motion: no-preference)`, and
  `globals.css` collapses durations under `reduce`. Movement then becomes an instant jump; nothing is lost.
- Don't animate layout properties on large areas, chain more than one movement per interaction, or loop anything
  except a loading skeleton.

## The company page

Research reads like an article (approved prototype: `prototype/workshop/research-prototype/`).

- **The answer is the headline.** One sentence computed from the numbers, then price against value, then why. A reader who
  stops after the first screen knows the view.
- **Detail folds.** `Fold` (`src/components/ui/fold.tsx`) holds everything a reader may want next: a title and a
  chevron. Never open more than one level by default.
- **One main action** in the header, chosen by status (start, check the plan, review and decide, refresh). Everything else
  is Ask, or in the More menu.
- **Four tabs:** Research, Financials, Valuation, Sources (`PageTabs`, the same sliding pill as `Segmented`).
- **Plain names.** Never a stored key, tag, run id or raw decimal. Names go through `plainLabel`, `plainProse` and
  `testName`. "Worth" is the base value a share; "Worst" and "Best" are the bear and bull cases.
- **Statement tables** open on the newest period, keep the line names fixed while the years scroll, indent parts under
  their total, and put growth in the last columns. The master table holds every line under fold-out groups. Comparing rows
  uses `COMPARE` and stacks use `STACK` from `palette.ts`, never a status colour.
- **Phones use the desktop look:** same colours, type, cards and order, stacked in one column with 16px inside every card. No
  separate phone theme. A tab strip or table that scrolls sideways fades on the side with more to see (`globals.css`).
- **Chart readout:** every dated line chart uses `useChartCursor`, `CursorLine` and `Tip` (`src/components/ui/chart-cursor.tsx`):
  point, touch or press the arrow keys for a navy box with the date and each line's value; Escape closes it.
- **Report price and latest price:** a comparison with the price always says which one, with the year ("31 Dec 2025").
- **Charts draw at their measured width** (`useWidth`, `src/components/ui/use-width.ts`), so labels keep their size on a
  phone.

## Accessibility

- Visible focus: a 2px navy outline, 2px offset, on every interactive element.
- Contrast: body text `--ink`/`--ink-2` on white; `--ink-3` only for meta of 12px and up; caution text uses
  `--caution-ink`.
- Charts carry `role="img"` and an `aria-label` that states the result; colour is never the only signal (pass marks
  have ✓ and × and screen-reader text).
- Combobox searches use `role="combobox"`, `aria-expanded`, `aria-controls` and `aria-activedescendant`.

## Checklist for a new screen

1. Start from `ui.page` and a display-face title, or a hero card if the page has one job (the Quant finder).
2. Lead with the number or the action. Add no explanatory captions (see The feel).
3. Use `Card`, `Tag`, `Segmented`, `BigNumber`, `ui.primary`/`ui.secondary` before new CSS; take every colour from tokens.
4. Give each state (loading, empty, error, partial data) one short sentence.
5. Check at 375px and 1280px wide, with keyboard only, and with reduced motion.

## Known gaps

- The financials module keeps its own `--fin-*` aliases and a few raw `rgba()` shadows; they map to the tokens above.

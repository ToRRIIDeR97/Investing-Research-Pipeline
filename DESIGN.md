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

The look is the "consumer remaster" (chosen November 2026, PR 147): friendly but professional, numbers first.

## The feel

- **Calm paper, white cards, one accent.** A warm cream page with a faint diamond grid; content sits on white cards with
  24px corners and a soft shadow. Navy is the only accent. Everything else is warm grey.
- **Numbers first.** Lead with the figure that matters (value per share, price, grade), big, in the display face. Put
  the explanation in a sentence under it, and the evidence below that.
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
| Page | `--page` | The body background (with the diamond grid) |
| Surface | `--tile` | Cards, popovers, the selected pill, inputs on focus |
| Soft surface | `--soft` | Resting search fields, tags, quiet panels |
| Hover / track | `--hover` | Row hover, the track behind pill bars |
| Lines | `--line`, `--line-soft`, `--line-strong` | Borders; soft for dividers inside cards, strong for secondary buttons |
| Text | `--ink`, `--ink-2`, `--ink-3`, `--ink-4` | Body, secondary, meta and captions, disabled and icons |
| Accent | `--navy`, `--navy-hover`, `--navy-3`, `--navy-2`, `--navy-soft` | Primary actions, selected text, links; `--navy-soft` for grade chips and table heads |
| Brand | `--sage` | The logo mark only |
| Status | `--positive`, `--critical`, `--caution` (dots, bars), `--caution-ink` (text) | Small numbers and dots only |

Charts: navy first, then `navy3`, `ink3`, `navy2`, `ink4` (`SERIES`). Never a status colour for a series.

### Quant colour

The Quant page uses colour more freely, because colour is the fastest way to read a grade or a scenario.

- **Grades:** five tones by letter, A green, B lime, C amber, D orange-red, F red (`gradeTone` in
  `src/components/quant/tones.ts`). Set `data-grade` on an element and use `var(--g-bg)` and `var(--g-ink)`: a tint
  behind, the strong colour on the letter. Used for the rail's grade tile and the finder's grade pills. The page shows one grade, PQ-Grade.
- **Scenarios:** bear red (`--case-bear`), base slate navy (`--case-base`), bull green (`--case-bull`), everywhere a
  case appears: the scenario tiles, the chart's path and band edges, and the table's row dots. Set `data-case` to get
  `--case-color` and `--case-tint`.
- **Scenario tiles:** upside first (workshop `prototype/workshop/scenario-tiles-v6.html`, door D3). No dots: the
  case name carries the colour. A meter runs from today's price to the case value; growth and exit multiple sit on a
  case-tinted pocket door that slides in from the left on hover or keyboard focus (on touch screens the picked tile
  keeps it open). The selected tile gets a fine case-coloured outline.
- **Summary rail:** layout R1 (`prototype/workshop/quant-rail.html`). Logo, then name with ticker and industry; price
  with its three-month move; sparkline; one verdict block (PQ-Grade letter and label, then the PulseScore gauge) tinted
  by grade; the trend signals as a 2×2 stat grid; research status and the button under a rule. Every group shares the
  rail's left and right edges, 16px between groups, and label/value pairs share a baseline.
- **Layout:** the Value/Trend tabs sit above both columns, and each tab opens with a context strip card (the
  how the company is valued, or the price data) so the summary rail and the first card start at the same height. The rail
  leads with the company logo.
- **How it was built:** workshop variant H3 (`prototype/workshop/how-it-was-built.html`). The metric weights lead as
  one navy-step bar with a key, then Inputs, Assumptions and Caveats are drawers with counts (Inputs open by default).
  Missing line items are struck-through red chips; engine flags are amber callouts; notes are plain lines.
- **Chart footers:** a chart card ends with a short "how to read it" line on the left and its settings as small stats
  on the right (the value path: discount rate, terminal growth, horizon), not a paragraph that repeats numbers shown
  elsewhere.
- **Exit multiples:** the card always shows the three exits the scenarios use, as case-coloured columns with bars;
  the multiple's own history chart sits under them only when there are two or more years, otherwise one quiet line
  says why.
- **Engine strip reveal:** the badge is a button. Clicking it grows its navy across the card (a clip-path circle from
  the badge), flips the badge to white and shows one plain sentence on how that engine values a company
  (`explainEngine`). Clicking it again, Escape or a click elsewhere closes it; hover does nothing.
- **Trend tab:** the same system as Value. Three signal tiles (trend template, Weinstein stage, RS rating) reuse the
  scenario tile: coloured name, big figure, meter (segments or a 0 to 99 bar with the 70 pass mark), and a pocket
  door with the detail. Chart cards end in a footer with small stats; conditions are green or red tinted rows under a
  segment meter; the 52-week position is a range bar with today's price as a dot.
- **Signals:** the PulseScore gauge runs red (overvalued) to green (undervalued); trend and stage facts carry a dot;
  unmet trend conditions are red, met ones green; returns and "vs price" figures are green or red.

## Type

| Use | Face | Size and weight |
| --- | --- | --- |
| Page title (`ui.heading h1`, Home greeting) | Plus Jakarta Sans (`--font-display`) | 28 to 34px, 700, letter-spacing −0.03em |
| Section title ("Your research") | Plus Jakarta Sans | 20px, 700 |
| Card title (`Card` `h2`) | Inter | 14px, 600 |
| Big number (`BigNumber`) | Plus Jakarta Sans | 44px (34px on phones), 700, −0.03em |
| Body | Inter (`--font-sans`) | 13px base, 14 to 15px for lead text, line-height 1.5 to 1.65 |
| Meta, captions | Inter | 12 to 13px, `--ink-3` or `--ink-2` |

Figures are tabular everywhere (`tnum`). Don't introduce another face or a weight under 400.

The font files live in `src/app/fonts/` (the subsets Google Fonts serves, SIL Open Font License), so no page waits for another host.
The layout preloads the two Latin files.

## Shape, depth and space

- Radii: cards `--radius-card` (24px; 18 to 22px for small cards and popovers), controls `--radius-control` (12px),
  pills and buttons `--radius-pill`.
- Shadows: `--shadow-card` for resting cards, `--shadow-pop` for popovers and lifted cards, `--shadow-navy` under navy
  buttons (`--shadow-navy-lift` on hover). Cards also carry a 1px `rgb(0 0 0 / 3.5%)` border.
- **Columns open the same way.** In a multi-column layout every column starts with the same kind of element: a
  section heading (20px display, 28px row, optional text link on the right) outside the cards, then the cards. Never
  start one column with a bare heading and the next with a card; their tops won't line up (Home's "Your research" and
  "Waiting on you").
- Page: `ui.page`, 1360px wide with 24px gutters. Card padding 22 to 24px; gaps 16 to 20px between cards, 28px between
  sections. Phones: 16 to 20px padding, stacked columns, no horizontal page scroll.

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
| An asset without a valuation | `AssetCard` shows "Open page" and, unless a run is under way, "Start research" or "Refresh research", never a dead-end sentence. An asset can come from a search or a Quant look-up, not only from a run |
| Something most readers can skip | `Fold` (title, short hint) |
| A one-line page introduction | `ui.intro` |
| A grade | A `--navy-soft` pill with a small label and the letter (see the Quant finder) |

Search fields are pills: a `--soft` resting fill, white with a navy ring (`0 0 0 4px var(--navy-soft)`) on focus, a
leading search icon, and a results popover of 48px rows with a logo or monogram, the name, and the ticker right-aligned.
Keyboard: arrows move, Enter opens, Escape closes; `/` focuses the page's main search.

Empty, loading and error states are sentences, not icons: "Nothing checked yet. Search above or try one of the quick
picks." Errors say what failed and offer "Try again".

Loading (workshop `prototype/workshop/quant-intl-round`, L1) uses `src/components/ui/loading.tsx`: `PageLoading` shows a
skeleton shaped like the page being loaded (`cards`, `list`, `detail`, `report`, `quant`, `panel`) after 300 ms, so
fast loads don't flash; `InlineLoading` is a few skeleton lines inside a card; slow work (a first Quant look-up) floats a
`StepProgress` card over the skeleton, whose steps follow typical timings and whose last step stays current until the
result arrives. Each is a `role="status"` region with a plain sentence for screen readers; the shimmer is the one
looping animation and stops under reduced motion. Never a bare "Loading…" line.

### Kit (`src/components/kit/kit.tsx`)

Shared by Quality, Timing, Calculator, Screener, Markets and Portfolio: `PageHead`, `Answer` (the verdict in one sentence), `Score`, `Stats`, `Checks`, `SourceNote` (where the numbers came from, and why not a filing), `DataTable`, `Slider`, `ShareBars` and `LineChart`. `Segmented` scrolls sideways when its options don't fit. The template is `prototype/workshop/finance-port/index.html`.

## Financials

Workshop `prototype/workshop/financials-charts.html`: chart builder C2, table T3.

- **Chart card:** name, then "show as" (Separate, Stacked, One total), Values or YoY %, Clear and "Save as bundle". Under
  it a command bar, a pill search field like the finder: type a line item, ratio or bundle and press Enter; bundles come
  first; each result shows its latest value; `/` focuses it. The chart sits right under it, and under the chart a small
  legend table, not pills: one row per series with its colour, name, latest value, an 8-period trend line, change on a
  year earlier (green or red; points for ratios), Bar/Line and remove. Under the table, plain text links: Sum into one
  line, Bundles, Suggested. The card ends in a footer: the first series' latest value and its change on a year earlier, and how to read it.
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

- **Buttons.** Primary buttons lift 1px on hover with a deeper navy shadow; primary and secondary buttons scale to
  `--press-scale` while pressed (80ms in, spring back). Pills and result rows squeeze the same way.
- **Cards that are links** lift 3px on hover with `--shadow-pop` and press to .98 to .985.
- **Popovers** enter with a short scale-and-fade (`finder-pop`: 6px down, .98 to 1).
- **Sliding selector.** Pill bars (main nav, `Segmented`, the financials toggles) use one white pill that glides to the
  selected item on the spring. On phones the main nav scrolls so the current page is in view. A faint ghost pill follows the pointer across the other items. Press and drag moves the
  pill with the pointer; releasing selects the item under it, as on iOS. Escape cancels a drag. Wire a bar with
  `useSlidingIndicator` and `<SlideLayers />`, or `<SlideGroup>` for plain markup
  ([`src/components/ui/sliding.tsx`](src/components/ui/sliding.tsx)); the CSS is under "Sliding selector" in
  `globals.css`. Items stay real buttons or links: a drag ends in an ordinary click, so keyboard and aria state are
  unchanged. Bars that scroll sideways on phones (the main nav) pass `dragTouch: false`, so a swipe still scrolls.
- **Reduced motion.** Every transition and animation sits in `@media (prefers-reduced-motion: no-preference)`, and
  `globals.css` collapses durations under `reduce`. Movement then becomes an instant jump; nothing is lost.
- Don't animate layout properties on large areas, chain more than one movement per interaction, or loop anything
  except a loading skeleton.

## Speed

A page should answer a click before the reader notices waiting. Four shared pieces do that; reach for them first.

- **Links load ahead** (`src/components/ui/link-intent.ts`). Resting on or pressing a link loads the page's code and starts
  its first database reads. The reads are listed in `src/lib/ui/page-data.ts`; never list one that asks a provider, a
  market-data source or a model, writes anything, or belongs to a page with a gate (run and review).
- **Reads are shared** (`readApi` in `src/lib/ui/api-read.ts`): the same address asked twice within a second is one
  request. Any write drops what was shared. Polls that follow a run, and what an action reloads on the run page, use `fetch`.
- **Full loads start their reads from the HTML** (`preloadReads`), while the page's code is still arriving.
- **Heavy panels load apart** (`lazyPanel`): charts, the full report and the notebook aren't part of the company page's
  first load. Preload a panel on idle or as soon as its view is known. Long lists use `useGradualList`.

## The company page

Research reads like an article (approved prototype: `prototype/workshop/research-prototype/`).

- **The answer is the headline.** One sentence computed from the numbers, then price against value, then why. A reader who
  stops after the first screen knows the view.
- **Detail folds.** `Fold` (`src/components/ui/fold.tsx`) holds everything a reader may want next: a title, a short grey
  hint on what is inside, a chevron. Never open more than one level by default.
- **One main action** in the header, chosen by status (start, check the plan, review and decide, refresh). Everything else
  is Ask, or in the More menu.
- **Four tabs:** Research, Financials, Valuation, Sources (`PageTabs`, the same sliding pill as `Segmented`).
- **Plain names.** Never a stored key, tag, run id or raw decimal. Names go through `plainLabel`, `plainProse` and
  `testName`. "Worth" is the base value a share; "Worst" and "Best" are the bear and bull cases.
- **Statement tables** open on the newest period, keep the line names fixed while the years scroll, indent parts under
  their total, and put growth in the last columns. The master table holds every line under fold-out groups. Comparing rows
  uses `COMPARE` and stacks use `STACK` from `palette.ts`, never a status colour.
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
2. Lead with the number or the action; put explanation in a sentence below it.
3. Use `Card`, `Tag`, `Segmented`, `BigNumber`, `ui.primary`/`ui.secondary` before new CSS; take every colour from tokens.
4. Give each state (loading, empty, error, partial data) a sentence.
5. Check at 375px and 1280px wide, with keyboard only, and with reduced motion.

## Known gaps

- The financials module keeps its own `--fin-*` aliases and a few raw `rgba()` shadows; they map to the tokens above.
- The Quant ticker page (`quant.module.css`) predates this document: its rail uses 14px grade boxes rather than the
  grade pill.

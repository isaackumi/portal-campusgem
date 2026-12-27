# Campus Gem design system

The source of truth is the code: `tailwind.config.ts`, `app/globals.css`, `components/ui/*`.
This page explains the rules so new screens match the old ones in both themes.

## Colour

Violet accents on paper and graphite. `neutral`, `slate` and `gray` share the same neutral scale. Light canvas is `#F6F6F6` and dark canvas is `#101012`.

| Role | Light | Dark | Use |
|------|-------|------|-----|
| Canvas (header, sidebar) | `neutral-100` | `neutral-950` | Behind everything |
| Content panel | `neutral-50` | `neutral-900` | `.app-content-panel` |
| Card | `card` + `shadow-card` | `card`, `border-card-edge` | `.dashboard-panel`, `Card` |
| Border | `neutral-200/80` | `white/[0.06]`–`white/10` | Cards, inputs, dividers |
| Ink: primary | `neutral-900` | `white` / `neutral-100` | Titles, values |
| Ink: secondary | `neutral-600`/`700` | `neutral-300` | Body |
| Ink: muted | `neutral-500` | `neutral-400` | Meta, labels |
| Brand action | `primary` / `primary-foreground` | `primary` / `primary-foreground` | Primary buttons, links |
| Logo | `brand-700` solid, "CG" monogram | `brand-600` | `BrandMark` only |

- Dark cards use OpenBot graphite `#212121`, with an 8% white border at rest and 16% white on interactive hover. Light cards retain a white surface.
- Dashboard headline metrics can opt into the solid OpenBot swatches using `StatCard`’s `plate` prop. Use dark ink on every plate.
- Sidebar icons use a consistent Lucide outline and the row’s text color. The current destination has a solid card surface and a violet marker.
- **Status colours are reserved:** emerald = good, amber = needs attention, red = problem.
  Always pair them with an icon or a label.
- **Every colour class needs a `dark:` pair.** `globals.css` has a fallback for older screens,
  but only when the element has no `dark:` class of the same kind.
- Tinted chips: `bg-{hue}-50 text-{hue}-700 ring-1 ring-inset ring-{hue}-600/20`, dark
  `bg-{hue}-400/10 text-{hue}-300 ring-{hue}-400/20` (see `Badge`).
- Categorical chart palette (fixed order):
  `#6366f1 #0d9488 #ea580c #db2777 #0284c7 #65a30d #a855f7 #b45309` in `lib/charts/theme.ts`.

## Keep it human (no "AI look")

People here can tell a generated UI at a glance. Avoid:

- **Gradients** on buttons, logos, icon tiles, text or page backgrounds. Solid colours only.
  (Allowed: edge fades on scroll strips, the dark scrim under text on a camera image.)
- **Gradient or coloured "accent" words** in titles. Titles are plain ink.
- **Sparkle, magic wand, lightning, lightbulb, crown, rocket icons**, and emoji in the interface.
  Emoji are fine inside messages people send (SMS, WhatsApp).
- **Glows and blur blobs:** no coloured shadows, no `blur-3xl` circles, no decorative circles.
- **An icon on everything.** No icon chips on stat cards; no tinted icon tiles beside titles.
  If a heading has an icon it is small and muted (`text-neutral-400`, dark `neutral-500`).
- **Hover lifts** (`-translate-y`) on cards; change the border colour instead.
- **AI-style copy:** "intelligence hub", "insights", "signals", "velocity", "journey",
  "unlock", "seamless", "in one place" slogans. Say what it is in plain words.

## Type

Native system typography for interface text and semibold titles. Apple devices use
San Francisco, with platform defaults elsewhere. Use the system monospace font
for IDs, codes and phone numbers in lists. Use `.app-page-title`, `.app-section-title`,
`.app-overline`, `.app-stat-label`, `.app-stat-value`, `.app-page-description`; don't invent sizes.

## Components

| Need | Use |
|------|-----|
| Page header | `PageHeader` (or `CampAdminPageHeader` inside camp) |
| Card | `.dashboard-panel` + `p-5`, title `.app-section-title` |
| Headline number | `StatCard`, or a linked KPI tile like the camp overview |
| Progress | `Meter` (`components/ui/meter.tsx`) |
| Parts of a whole | `SegmentedBar`: legend always shows label + count |
| Chip | `Badge` with `success` / `warning` / `danger` / `secondary` / `brand` / `outline` |
| Person | `PersonAvatar` (stable pastel per person) |
| Bulk actions | Floating bar at the bottom centre once rows are selected |
| Long jobs (bulk SMS) | `useBackgroundJobs().start(...)`, never block the page |
| Data table | `DataTable` for search and pagination, or `Table` for static rows. Use `card-edge` for rules and `accent` for selection. |
| Inputs and overlays | Shared `Input`, `Textarea`, `Select`, `Dialog`, and `DropdownMenu` use the semantic input, card, popover, and focus tokens. |
| Search | ⌘K palette (`components/command-palette.tsx`); list pages also get their own search box |

## Charts

- One series → no legend; the title names it. Bars `#4f46e5` (light) / `#6366f1` (dark),
  4px rounded tops, recessive grid (`currentColor` at 12%), tooltip on hover.
- Never a dual axis. Status colours only for status.
- Give every chart a text summary (`figcaption` or `sr-only`).
- Check palettes with the data-viz validator before adding a categorical one.

## Interaction

- Primary action top-right of the page header; destructive actions confirm.
- Optimistic updates for one-tap actions (e.g. call outcomes), with a toast and rollback on error.
- Empty states say what's missing and offer the next step.
- Keyboard: ⌘K or `/` opens search; dialogs trap focus; every icon-only button has a label.

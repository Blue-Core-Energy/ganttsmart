# GanttSmart UX & Accessibility Audit Findings

**Scope:** `src/App.tsx`, `src/AppRouter.tsx`, `src/pages/NotFound.tsx`, `src/components/*.tsx`, `src/utils/avatar.tsx`, `src/utils/colors.ts`, `src/index.css`, `index.html`
**Viewports & Themes:** Desktop 1024×900, 1440×900, 1920×1080 in Dark and Light themes (`ux/shots/*.png`); mobile `<768px` out of scope per IT-207
**Methods:**
1. Impeccable 5-dimension technical audit (`impeccable context --target .`, `impeccable detect src/`, and live CDP DOM/pixel contrast scan via `impeccable detect --cdp 9222` on dark and light themes)
2. Web Interface Guidelines compliance review (`web-design-guidelines/references/command.md`)
3. Visual inspection of 42 baseline Playwright screenshots (`ux/shots/`)
4. Cross-check against closed issues `IT-249` and `IT-252`

---

## Audit Health Score

| # | Dimension | Score | Key Finding |
|---|---|---|---|
| 1 | Accessibility | 2 / 4 | Multiple WCAG AA contrast failures (completed rows 2.0:1, avatars 1.9:1, date ruler 2.4–3.5:1), unlayered `*:focus-visible` overriding `outline-none`, `SlideOverShell` missing Tab focus trap/restoration, missing `<main>`/skip-link/loading `aria-live`, sub-24px interactive targets |
| 2 | Performance | 3 / 4 | Lazy-loaded panels/dialogs/DayPicker, memoized `GanttRow`, CSS grid background, `rAF`-throttled drags; `transition-all` in 6 places and unvirtualized >50-row lists (deferred) |
| 3 | Theming | 3 / 4 | Cohesive CSS token system across dark/light/print; contrast failures on `--color-text-muted` / `--color-state-not-started` / avatar palette / stacked row opacity, plus hardcoded hex strokes in `DependencyArrows.tsx` |
| 4 | Responsive Design | 3 / 4 | Sticky-column ratio guard (`onlyTaskFrozen` at 1024px) and viewport-clamped `AnchoredPopover` work cleanly across 1024–1920px; missing `overscroll-behavior: contain` on scrollable modals/drawers and sub-24px targets |
| 5 | Implementation Integrity | 3 / 4 | Coherent shared primitives (`ModalDialog`, `SlideOverShell`, `AnchoredPopover`, `CellMenu`, `SingleDatePicker`); `PRODUCT.md`/`DESIGN.md` absent so integrity rests on detector + code evidence; global `0.01ms` reduced-motion kill, missing `type="button"`, `...` vs `…` |
| **Total** | | **14 / 20** | **Good — address Accessibility & Contrast P1s** |

---

## Implementation Integrity Verdict

**Conditional Pass.** GanttSmart uses well-factored, domain-specific primitives (`ModalDialog`, `SlideOverShell`, `AnchoredPopover`, `CellMenu`, `SingleDatePicker`) with zero generic marketing bloat. However, no `PRODUCT.md` or `DESIGN.md` exists yet, and live CDP scanning + visual review surfaced systemic contrast, focus-layering, and target-sizing gaps.

### Detector Output & False-Positive Triage

- **Static `impeccable detect --json src/`:** 170 files scanned with regex matching; 0 primary static findings.
- **Live CDP `impeccable detect --cdp 9222` (1440×900 dark & light across Gantt, DetailPanel, DaysOffDialog):**
  - **Confirmed real issues:**
    - `low-contrast` (dark & light): Completed row text/bars (`2.0–4.2:1`), date-ruler weekday sub-labels (`2.8–3.1:1`), current-day header (`3.5–4.1:1`), company day-off header cells (`2.4–3.8:1`), implicit `~` dates (`3.3–3.9:1`), dark `bar-not-started` (`3.7:1`), and `Avatar` initials on `#eab308` (`1.9:1`), `#a855f7` (`4.0:1`), `#6366f1` (`4.47:1`).
    - `tiny-text` / `undersized-ui-text` (objective in dialogs/legends): `10.5px` headings/labels in `DaysOffDialog.tsx`, `Header.tsx`, `Legend.tsx`, `FilterBar.tsx`.
  - **Verified false positives / chart-domain exceptions:**
    - `side-tab` on `.gantt-bar::after`: 3px right-edge drag-resize affordance on Gantt timeline bars, not a decorative card border.
    - `ai-color-palette` on `.nonwork-person`: Teal `#0d9488`/`#14b8a6` diagonal hatching distinguishes per-person PTO from pink company holidays.
    - `repeating-stripes-gradient` on `.nonwork-company` / `.nonwork-person`: Intentional hatching pattern (`src/index.css:234`) to separate non-work spans from weekend shading.
    - `tiny-text` / `undersized-ui-text` inside 28px-wide timeline cells (`8px` `We`/`Th` sub-labels) and `24px`-tall bars (`10.5px` bar text): Raising above `11px` without changing `dayWidth`/`BAR_HEIGHT` breaks chart density; contrast is fixed objectively, size changes deferred to `ux/proposals.md`.

### Cross-Check Against `IT-249` & `IT-252`

- **`IT-249` (closed as Duplicate of `IT-216`):** `ModalDialog.tsx` implements Tab focus trapping (`openModalStack`), capture-phase `Escape`, and `isConnected` focus restoration for `FeedbackDialog`, `DaysOffDialog`, and `Onboarding`. **Gap remaining outside `IT-249`:** `SlideOverShell.tsx` (`DetailPanel`, `MilestonePanel`) still lacks Tab focus trapping and focus restoration on close — tracked below as `F-04`.
- **`IT-252` (closed as Duplicate of `IT-222`):** `DAY_PICKER_RANGE_CLASSNAMES` (`src/components/dayPickerClassNames.ts`) inherits `day_button` `focus-visible:ring-2` and `disabled:*` styling. **Gap remaining:** `button_previous` / `button_next` are `p-1` (<24×24px) — tracked below as `F-08`/`F-15`.

---

## Triaged Findings by Severity

### P0 — Blocking

None. All primary workspace flows are completable via pointer and keyboard without hard traps.

### P1 — Major

| ID | Issue | Location | Category | Triage |
|---|---|---|---|---|
| **F-01** | **Unlayered `*:focus-visible` overrides Tailwind `outline-none`** — `*:focus-visible` in `src/index.css:121-124` has higher cascade priority than `@layer utilities` (`outline-none`, `focus-visible:outline-none`), drawing a purple outline around entire modal/drawer shells (`Onboarding`, `MilestonePanel` in `ux/shots/onboarding-1024x900-light.png` and `ux/shots/milestone-panel-1024x900-dark.png`) and double focus rings on form inputs (`ux/shots/days-off-dialog-1024x900-dark.png`). Move `*:focus-visible` into `@layer base`, ensure inputs using `outline-none focus:border-accent` also show `focus-visible:ring-1 focus-visible:ring-accent`, and remove `outline-none` (or add `focus-visible:outline-2 focus-visible:outline-accent`) on `DependencyArrows.tsx:116`. | `src/index.css:121-124`, `src/components/DependencyArrows.tsx:116`, `DaysOffDialog.tsx`, `FeedbackDialog.tsx`, `CellMenu.tsx`, `DependencyCellPopover.tsx`, `ColumnFilterPopover.tsx`, `FolderBreadcrumb.tsx`, `GanttChart.tsx` | Accessibility / Focus | **Objective (fix)** |
| **F-02** | **WCAG AA contrast failures on completed rows, date ruler, implicit dates, and not-started bars** — Stacked opacities (`opacity-65` on row + `opacity-75` on title) drop completed row titles to `2.0:1` (light) / `2.2:1` (dark), IDs to `2.6:1`/`2.9:1`, assignees to `2.7:1`/`3.2:1`, completed due dates to `2.1:1` (light), and done bars to `3.8:1` (dark)/`4.2:1` (light). Date ruler `text-text-muted/70` measures `2.8–3.1:1`; current day `text-accent` measures `3.5–4.1:1`; day-off headers over `.nonwork-company` measure `2.4–3.8:1`; implicit `~` dates (`opacity-75`) measure `3.3–3.9:1`; dark `bar-not-started` measures `3.7:1`. Fix by removing double opacity on completed rows/implicit dates, strengthening `--color-text-muted`/today/day-off header contrast, and darkening bar backgrounds (`--color-state-not-started`, `--color-state-done`, `--color-state-in-progress`) for ≥4.5:1 text contrast. | `src/index.css`, `src/components/GanttRow.tsx:1136,1292,1359,1757,1955`, `src/components/GanttChart.tsx:2356,2360,2370`, `src/components/MilestonePanel.tsx:187` | Accessibility / Theming | **Objective (fix)** |
| **F-03** | **WCAG AA contrast failures on Avatar palette** — White `#ffffff` initials over `#eab308` (`1.9:1`), `#06b6d4` (`2.5:1`), `#22c55e` (`2.3:1`), `#f97316` (`2.8:1`), `#a855f7` (`4.0:1`), `#6366f1` (`4.47:1`), `#ec4899`, `#14b8a6` fail 4.5:1. Darken avatar palette stops to accessible 600/700 values (≥4.5:1 with `#ffffff`). | `src/utils/avatar.tsx:2-15` | Accessibility / Contrast | **Objective (fix)** |
| **F-04** | **`SlideOverShell` lacks Tab focus trap and focus restoration on close** — `DetailPanel` and `MilestonePanel` set `role="dialog" aria-modal="true"` and focus the panel on open, but `Tab` walks out into the background Gantt table and closing does not return focus to the opener. Add Tab focus trapping and `isConnected` focus restoration matching `ModalDialog`. | `src/components/SlideOverShell.tsx:13-84` | Accessibility / Keyboard | **Objective (fix)** |
| **F-05** | **Missing accessible name on `DetailPanel` dependency remove button** — `DependencyChip` remove `<button>` has only `title` and `<X aria-hidden="true" />`, leaving its accessible name empty, and omits `type="button"`. Add `type="button"` and `aria-label`. | `src/components/DetailPanel.tsx:193-202` | Accessibility / ARIA | **Objective (fix)** |
| **F-06** | **Missing `<main>` landmark, skip-to-content link, and workspace `<h1>`** — `App.tsx`, `GanttView.tsx`, `LinearConnect.tsx`, `SessionExpired.tsx`, and `NotFound.tsx` have no `<main>` landmark; `GanttView` has no skip link or `<h1>` (screen-reader `sr-only` heading or semantic heading hierarchy). | `src/components/GanttView.tsx`, `src/components/LinearConnect.tsx`, `src/components/SessionExpired.tsx`, `src/pages/NotFound.tsx`, `src/components/GanttChart.tsx:1631,1658,1726` | Accessibility / Semantics | **Objective (fix)** |
| **F-07** | **Unannounced loading, error, and form-validation states** — `GanttChart` loading view lacks `role="status"` / `aria-live="polite"`; `GanttChart` error view lacks `role="alert"`; `FeedbackDialog` title `validationError` lacks `role="alert"` and `aria-invalid`/`aria-describedby`; `App.tsx` / `AppRouter.tsx` spinners lack `role="status"` / `aria-label`. | `src/components/GanttChart.tsx:1613-1648`, `src/components/FeedbackDialog.tsx:379-395`, `src/App.tsx:11-17`, `src/AppRouter.tsx:17-23` | Accessibility / Live Regions | **Objective (fix)** |
| **F-08** | **Interactive targets < 24×24 CSS px (WCAG 2.5.8)** — Undersized targets without 24px spacing: `ColumnPicker` trigger (`20×20px`), `GanttChart` filter funnels (`16×16px`), `GanttChart` clear search (`16×16px`), `GanttChart` project-group chevron (`20×20px`), `GanttChart`/`GanttRow` milestone diamonds (`20×20px`), `GanttRow` status dot (`20×20px`) & tree chevron (`18×18px`), `FilterBar` chip remove (`16×16px`), `FolderBreadcrumb` clear search (`20×20px`), `DependencyCellPopover` chip remove (`~14×14px`), `DetailPanel` chip remove (`~14×14px`), `dayPickerClassNames` prev/next (`~22×22px`). Expand hit boxes to ≥24×24px (using negative margins/min-dimensions where layout height is fixed). | `ColumnPicker.tsx:59`, `GanttChart.tsx:1801,1990,2274,2301`, `GanttRow.tsx:894,1033,2160`, `FilterBar.tsx:243`, `FolderBreadcrumb.tsx:581`, `DependencyCellPopover.tsx:273`, `DetailPanel.tsx:194`, `dayPickerClassNames.ts:9-11` | Accessibility / Targets | **Objective (fix)** |
| **F-09** | **Clickable `<div role="presentation" onClick>` cell wrappers & missing focus ring on chip remove / text links** — `GanttRow.tsx` puts `onClick` on `<div role="presentation">` instead of directly on the semantic `<button>` for `assignee`, `status`, `priority`, `blockedBy`, and `blocks` cells; `DependencyCellPopover.tsx:273` uses `focus:outline-none` without a focus ring. | `src/components/GanttRow.tsx:1173-1200,1243-1279,1545-1571,1666-1703`, `src/components/DependencyCellPopover.tsx:273` | Accessibility / Semantics | **Objective (fix)** |

### P2 — Minor

| ID | Issue | Location | Category | Triage |
|---|---|---|---|---|
| **F-10** | **Global `0.01ms !important` `prefers-reduced-motion` kill** — Suppresses all transitions/spinners indiscriminately instead of disabling slide/transform animations while keeping state feedback intact. | `src/index.css:268-276` | Accessibility / Motion | **Objective (fix)** |
| **F-11** | **Missing `type="button"` on non-submit buttons** — Risk of accidental form submission or inconsistent defaults (`Header.tsx:207`, `Onboarding.tsx:83,92,101`, `ErrorBoundary.tsx:59`, `SessionExpired.tsx:12`, `DetailPanel.tsx:193`). | `Header.tsx`, `Onboarding.tsx`, `ErrorBoundary.tsx`, `SessionExpired.tsx`, `DetailPanel.tsx` | Implementation Integrity | **Objective (fix)** |
| **F-12** | **Missing `overscroll-behavior: contain` on scrollable modals/drawers & fine-pointer `overscroll-behavior: none` on `html`** — Scroll chaining can leak from `DaysOffDialog`, `FeedbackDialog`, and `SlideOverShell` to background page. | `src/index.css`, `src/components/ModalDialog.tsx:56`, `src/components/DaysOffDialog.tsx:83`, `src/components/SlideOverShell.tsx:76` | Responsive / Touch & Scroll | **Objective (fix)** |
| **F-13** | **`transition-all` used instead of explicit CSS properties** — Animate specific properties (`width`, `colors`, `opacity`, `background-color`) instead of `all`. | `Onboarding.tsx:62`, `DetailPanel.tsx:107`, `SlideOverShell.tsx:154`, `ThemeToggle.tsx:34`, `FilterBar.tsx:105,130,152`, `GanttChart.tsx:2301` | Performance / Animation | **Objective (fix)** |
| **F-14** | **ASCII `...` instead of `…` in loading & placeholder copy** — Use typographic ellipsis `…`. | `GanttChart.tsx:1617`, `DaysOffDialog.tsx:125`, `FeedbackDialog.tsx:410,425,440,458,473` | Implementation Integrity | **Objective (fix)** |
| **F-15** | **Header account menu stays open on `Tab` out** — `FolderBreadcrumb` closes on `Tab` blur, whereas `Header.tsx` account menu remains open until outside click or `Escape`. Close on `focusout` outside `accountRef`. | `src/components/Header.tsx:313-333` | Accessibility / Keyboard | **Objective (fix)** |
| **F-16** | **Sub-11px functional labels in dialogs/legends/headers (`text-[10.5px]`)** — Raise section headings and labels in `DaysOffDialog`, `Header`, `Legend`, and `FilterBar` to `text-[11px]`. | `DaysOffDialog.tsx:246`, `Header.tsx:509`, `Legend.tsx:16,46,65`, `FilterBar.tsx:177` | Accessibility / Typography | **Objective (fix)** |
| **F-17** | **Missing `autoComplete="off"` / `spellCheck={false}` on search & issue-ID inputs** — Issue ID comboboxes and search fields should disable spellcheck and autocomplete (`spellCheck={false}`, `autoComplete="off"`). | `GanttChart.tsx:2250`, `FolderBreadcrumb.tsx:555`, `CellMenu.tsx:132`, `DependencyCellPopover.tsx:284`, `ColumnFilterPopover.tsx:238` | Implementation Integrity / Forms | **Objective (fix)** |

### P3 / Subjective — Deferred to `ux/proposals.md`

| ID | Issue | Location | Category | Triage |
|---|---|---|---|---|
| **S-01** | Timeline day-ruler `8px` weekday sub-labels & `10px` day numbers on 28px columns | `GanttChart.tsx:2354,2370` | Typography / Chart Density | **Subjective (defer to `ux/proposals.md`)** |
| **S-02** | Default table columns (`788px`) vs `1024px` viewport timeline breathing room (`onlyTaskFrozen` fallback) | `scheduleColumns.ts:30-43,230` | Layout / Desktop | **Subjective (defer to `ux/proposals.md`)** |
| **S-03** | Keyboard bar-nudging alternative for Gantt bar drags (`Start`/`Due`/`Duration` cells exist today) | `GanttRow.tsx:1934` | Keyboard / Interaction | **Subjective (defer to `ux/proposals.md`)** |
| **S-04** | Virtualization for >50-row workspaces & visual refinement of `.gantt-bar::after` | `GanttChart.tsx`, `index.css:171` | Performance / Visual Style | **Subjective (defer to `ux/proposals.md`)** |
| **S-05** | Copy consistency (`Try Again` vs `Retry`, Onboarding emoji, Title Case, Clear vs Reset) | Multiple components | Copy / Wording | **Subjective (defer to `ux/proposals.md`)** |
| **S-06** | Sub-11px dense table/bar micro-labels (`10px` IDs, `10.5px` 24px-bar labels, `9px` `20×20` avatars) | `GanttRow.tsx`, `avatar.tsx` | Typography / Chart Density | **Subjective (defer to `ux/proposals.md`)** |
| **S-07** | Create `PRODUCT.md` and `DESIGN.md` via `/impeccable init` & `/impeccable document` | Repo root | Documentation | **Subjective (defer to `ux/proposals.md`)** |

---

## Web Interface Guidelines Compliance (`file:line`)

### `src/index.css`
- `src/index.css:121` — unlayered `*:focus-visible` overrides `@layer utilities` `outline-none`
- `src/index.css:268` — `prefers-reduced-motion` uses global `0.01ms !important` kill
- `src/index.css:5` — missing `overscroll-behavior: none` on `html` under `@media (pointer: fine)`
- `src/index.css:51,83` — `--color-state-not-started` fails 4.5:1 contrast with white bar text in dark theme (`3.7:1`)

### `src/App.tsx` & `src/AppRouter.tsx` & `src/pages/NotFound.tsx`
- `src/App.tsx:13` — loading spinner lacks `role="status"` / `aria-label`
- `src/AppRouter.tsx:19` — loading spinner lacks `role="status"` / `aria-label`
- `src/pages/NotFound.tsx:5` — missing `<main>` landmark

### `src/components/GanttView.tsx`
- `src/components/GanttView.tsx:512` — missing skip link, `<main>` landmark, and `<h1>` heading

### `src/components/Header.tsx`
- `src/components/Header.tsx:207` — Sync `<button>` missing `type="button"`
- `src/components/Header.tsx:333` — account menu does not close on `Tab` leaving menu
- `src/components/Header.tsx:509` — `Theme` label `text-[10.5px]` below 11px floor

### `src/components/FilterBar.tsx`
- `src/components/FilterBar.tsx:105,130,152` — `transition-all` → list explicit properties
- `src/components/FilterBar.tsx:177` — `Filters` label `text-[10.5px]` below 11px floor
- `src/components/FilterBar.tsx:243` — chip clear `<button>` is `w-4 h-4` (`16×16px` < 24px)

### `src/components/FolderBreadcrumb.tsx`
- `src/components/FolderBreadcrumb.tsx:555` — search `<input>` missing `autoComplete="off"` and `spellCheck={false}`
- `src/components/FolderBreadcrumb.tsx:581` — `Clear search` `<button>` is `w-5 h-5` (`20×20px` < 24px)

### `src/components/ColumnPicker.tsx`
- `src/components/ColumnPicker.tsx:59` — trigger `<button>` is `w-5 h-5` (`20×20px` < 24px)

### `src/components/ColumnFilterPopover.tsx` & `src/components/dayPickerClassNames.ts`
- `src/components/ColumnFilterPopover.tsx:238` — assignee search `<input>` missing `autoComplete="off"` / `spellCheck={false}`
- `src/components/dayPickerClassNames.ts:9-11` — `button_previous`/`button_next` `< 24×24px` (`p-1`)

### `src/components/GanttChart.tsx`
- `src/components/GanttChart.tsx:1614` — loading state missing `role="status"` / `aria-live="polite"`
- `src/components/GanttChart.tsx:1617` — `"..."` → `"…"`
- `src/components/GanttChart.tsx:1626` — error state missing `role="alert"`
- `src/components/GanttChart.tsx:1631,1658,1726` — `<h3>` without preceding `<h2>` under `<main>`
- `src/components/GanttChart.tsx:1801` — milestone diamond handle `w-5 h-5` (`20×20px` < 24px)
- `src/components/GanttChart.tsx:1990` — project-group toggle `w-5 h-5` (`20×20px` < 24px)
- `src/components/GanttChart.tsx:2250` — search `<input>` missing `autoComplete="off"` / `spellCheck={false}`
- `src/components/GanttChart.tsx:2274` — clear search `<button>` `w-4 h-4` (`16×16px` < 24px)
- `src/components/GanttChart.tsx:2301` — filter funnel `<button>` `w-4 h-4` (`16×16px` < 24px) and `transition-all`
- `src/components/GanttChart.tsx:2356,2360,2370` — date ruler contrast (`2.4–4.1:1`)

### `src/components/GanttRow.tsx`
- `src/components/GanttRow.tsx:894` — status bubble `<button>` `w-5 h-5` (`20×20px` < 24px)
- `src/components/GanttRow.tsx:1033` — tree collapse `<button>` `w-[18px] h-[18px]` (`18×18px` < 24px)
- `src/components/GanttRow.tsx:1136,1757,1955` — stacked opacity on completed rows (`2.0–4.2:1`)
- `src/components/GanttRow.tsx:1173,1243,1545,1666` — `<div role="presentation" onClick>` wrapping `<button>`
- `src/components/GanttRow.tsx:1292,1359` — `opacity-75` on implicit `~` dates (`3.3–3.9:1`)
- `src/components/GanttRow.tsx:2160` — inline milestone diamond `w-5 h-5` (`20×20px` < 24px)

### `src/components/DependencyArrows.tsx`
- `src/components/DependencyArrows.tsx:116` — `outline-none` on focusable `role="button"` `<path>` with no focus-visible indicator

### `src/components/DependencyCellPopover.tsx` & `src/components/CellMenu.tsx`
- `src/components/DependencyCellPopover.tsx:273` — `focus:outline-none` without focus-visible replacement and `< 24×24px` target
- `src/components/DependencyCellPopover.tsx:284` — issue ID `<input>` missing `autoComplete="off"` / `spellCheck={false}`
- `src/components/CellMenu.tsx:132` — search `<input>` missing `autoComplete="off"` / `spellCheck={false}`

### `src/components/SlideOverShell.tsx`, `DetailPanel.tsx`, `MilestonePanel.tsx`
- `src/components/SlideOverShell.tsx:13-84` — missing Tab focus trap and focus restoration on close; missing `overscroll-behavior-contain` on scrollable panel bodies
- `src/components/SlideOverShell.tsx:154` — `transition-all` → `transition-[width]`
- `src/components/DetailPanel.tsx:107` — `transition-all` → `transition-[width]`
- `src/components/DetailPanel.tsx:193-202` — remove dependency `<button>` missing `type="button"` and `aria-label`, `< 24×24px` target
- `src/components/MilestonePanel.tsx:187` — `opacity-75` on implicit date fails contrast

### `src/components/ModalDialog.tsx`, `DaysOffDialog.tsx`, `FeedbackDialog.tsx`, `Onboarding.tsx`
- `src/components/ModalDialog.tsx:56` — missing `overscroll-behavior-contain`
- `src/components/DaysOffDialog.tsx:83` — missing `overscroll-behavior-contain`
- `src/components/DaysOffDialog.tsx:125` — `"..."` → `"…"`
- `src/components/DaysOffDialog.tsx:246` — `h3` at `text-[10.5px]` below 11px floor
- `src/components/FeedbackDialog.tsx:394` — `validationError` missing `role="alert"` and `#feedback-title` missing `aria-invalid`/`aria-describedby`
- `src/components/FeedbackDialog.tsx:410,425,440,458,473` — `"..."` → `"…"`
- `src/components/Onboarding.tsx:62` — `transition-all` → `transition-[width,background-color]`
- `src/components/Onboarding.tsx:83,92,101` — `<button>` elements missing `type="button"`

### `src/components/LinearConnect.tsx`, `SessionExpired.tsx`, `ErrorBoundary.tsx`, `Legend.tsx`, `Toast.tsx`
- `src/components/LinearConnect.tsx:44` — missing `<main>` landmark and `<h1>` (`<h2>` used as top heading)
- `src/components/SessionExpired.tsx:9,12` — missing `<main>` landmark; Reload `<button>` missing `type="button"`
- `src/components/ErrorBoundary.tsx:59` — Try Again `<button>` missing `type="button"`
- `src/components/Legend.tsx:16,46,65` — section headers at `text-[10.5px]` below 11px floor
- `src/components/Toast.tsx` — ✓ pass (`role="status"`, `aria-live`, hover/focus pause, `aria-label` on dismiss)

### `src/utils/avatar.tsx`
- `src/utils/avatar.tsx:2-15` — bright background hexes fail 4.5:1 contrast with white initials (`1.9–4.47:1`)

---

## Positive Findings

- **`ModalDialog.tsx` focus management:** Complete modal stack, `Tab`/`Shift+Tab` trap, capture-phase `Escape`, and `isConnected` focus restoration (`IT-216`).
- **`AnchoredPopover.tsx` positioning & dismissal:** Viewport clamping, `ResizeObserver` repositioning, nested stack `Escape`, scroll-movement gating for sticky columns, and focus restoration.
- **`Toast.tsx` live announcements:** `role="status"`, `aria-live="polite"`/`"assertive"`, pause-on-hover/focus timer, and labeled dismiss buttons.
- **`GanttChart.tsx` sticky-column responsive guard:** `computeStickyColumnOffsets` (`MAX_FROZEN_WIDTH_RATIO = 0.65`) keeps the timeline reachable at `1024px` width even when multiple columns are enabled, and `ResizeHandle` implements keyboard `ArrowLeft`/`ArrowRight` + WAI-ARIA `role="separator"`.
- **`GanttRow.tsx` keyboard row navigation & `DependencyArrows.tsx` keyboard selection:** Rows support `ArrowUp`/`ArrowDown`, `Alt+Arrow` reorder, `Enter`/`i` details, `s` status, `F2` rename, and `DependencyArrows` supports `Tab` + `Enter`/`Delete` removal.

---

## Reverted

*None yet.*

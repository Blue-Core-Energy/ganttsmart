---
name: GanttSmart
description: Linear-native interactive Gantt timeline and schedule workspace for engineering teams.
colors:
  primary: "#5e6ad2"
  primary-hover: "#525ec9"
  primary-text: "#8b95eb"
  bg-primary: "#08090a"
  bg-header: "#16171b"
  bg-secondary: "#181a1f"
  bg-card: "#101114"
  bg-hover: "#1f2127"
  border-primary: "#22242a"
  border-secondary: "#2e313a"
  text-primary: "#f7f8f8"
  text-secondary: "#a1a7b3"
  text-muted: "#9ba1ae"
  state-done: "#3f7856"
  state-done-hover: "#15803d"
  state-overdue: "#dc2626"
  state-in-progress: "#3062e0"
  state-late-start: "#a14608"
  state-not-started: "#686873"
  milestone: "#f59e0b"
  cross-project: "#8b5cf6"
  day-off-company: "#f472b6"
  day-off-person: "#14b8a6"
typography:
  headline:
    fontFamily: "Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 600
    lineHeight: 1.35
    letterSpacing: "-0.011em"
  body:
    fontFamily: "Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif"
    fontSize: "0.8125rem"
    fontWeight: 400
    lineHeight: 1.4
    letterSpacing: "-0.011em"
  label:
    fontFamily: "Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif"
    fontSize: "0.6875rem"
    fontWeight: 600
    lineHeight: 1.2
    letterSpacing: "0.04em"
  mono:
    fontFamily: "'JetBrains Mono', ui-monospace, 'SF Mono', Menlo, monospace"
    fontSize: "0.6875rem"
    fontWeight: 500
    lineHeight: 1.2
    letterSpacing: "0.02em"
rounded:
  sm: "4px"
  md: "6px"
  lg: "8px"
  pill: "9999px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "24px"
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "#ffffff"
    typography: "{typography.body}"
    rounded: "{rounded.md}"
    padding: "6px 12px"
  button-primary-hover:
    backgroundColor: "{colors.primary-hover}"
  button-ghost:
    backgroundColor: "transparent"
    textColor: "{colors.text-secondary}"
    typography: "{typography.body}"
    rounded: "{rounded.md}"
    padding: "6px 10px"
    height: "28px"
  button-ghost-hover:
    backgroundColor: "{colors.bg-hover}"
    textColor: "{colors.text-primary}"
  input-search:
    backgroundColor: "{colors.bg-card}"
    textColor: "{colors.text-primary}"
    typography: "{typography.body}"
    rounded: "{rounded.md}"
    padding: "0 8px 0 24px"
    height: "28px"
  chip-filter:
    backgroundColor: "{colors.bg-secondary}"
    textColor: "{colors.text-secondary}"
    typography: "{typography.label}"
    rounded: "{rounded.sm}"
    padding: "4px 8px"
  gantt-bar-in-progress:
    backgroundColor: "{colors.state-in-progress}"
    textColor: "#ffffff"
    typography: "{typography.label}"
    rounded: "{rounded.sm}"
    height: "28px"
  dialog-card:
    backgroundColor: "{colors.bg-card}"
    textColor: "{colors.text-primary}"
    rounded: "{rounded.lg}"
    padding: "16px"
---

## Overview

**Creative North Star: "High-density engineering schedule console"**

GanttSmart is built to feel like an authentic extension of Linear rather than a generic SaaS charting widget. Every surface prioritizes rapid schedule scanning across dozens of projects and hundreds of issues, pairing near-black matte darkroom surfaces (`#08090a`) and crisp `1px` hairline dividers (`#22242a`) with restrained indigo focus cues and high-contrast semantic timeline bars.

A full light-theme polarity (`#f7f8fa` canvas, `#fbfbfc` chrome, `#ffffff` cards) and a clean print stylesheet mirror the same token structure so screen reviews, exported PNG/PDF snapshots, and printed schedules retain identical hierarchy and WCAG 2.1 AA contrast (`≥4.5:1` text, `≥3:1` graphical UI).

**Key Characteristics:**
- Dark-first Linear-native palette with full high-contrast light and print token parity
- Tabular `44px` row rhythm (`28px` timeline bars, `28px` day columns) tuned for dense horizontal scanning
- Semantic schedule-state bar colors decoupled from priority and theme accents
- Keyboard-first accessibility (`2px` focus rings, `≥24×24px` targets, ARIA traps, `Shift+Arrow` bar nudging)

## Colors

### Primary
- **Linear Indigo** (`#5e6ad2`, hover `#525ec9`, text `#8b95eb` dark / `#4653c0` light): Reserved for active focus rings, primary action buttons, active filter badges, today's column indicator, and initiative/milestone highlights.

### Secondary (Schedule States & Domain Markers)
- **Progress Cobalt** (`#3062e0` dark / `#2563eb` light, gradient from `#1d4ed8`): Active `In progress` bars.
- **Schedule Emerald** (`#3f7856` resting, `#15803d` hover): Completed `Done` bars, muted at rest so incomplete work leads visual attention while still exceeding 4.5:1 text contrast.
- **Urgent Crimson** (`#dc2626`, gradient from `#b91c1c` dark / `#991b1b` light): `Overdue` bars and dependency violation highlights.
- **Late-Start Amber** (`#a14608`, gradient from `#7c2d12`): `Late to start` bars whose start date has passed without starting.
- **Pending Slate** (`#686873` dark / `#52525b` light): `Not started` bars.
- **Domain Accents**: Milestone Amber (`#f59e0b` dark / `#b45309` light), Cross-Project Violet (`#8b5cf6` dark / `#7c3aed` light), Company Day-Off Rose (`#f472b6` dark / `#db2777` light), and Personal Day-Off Teal (`#14b8a6` dark / `#0d9488` light).

### Neutral
- **Obsidian Canvas** (`#08090a` dark / `#f7f8fa` light): Primary page and sticky-cell background.
- **Chrome Slate** (`#16171b` dark / `#fbfbfc` light): Header, filter bar, and table header surfaces.
- **Card & Hover Surfaces** (`#101114` card / `#1f2127` hover dark; `#ffffff` card / `#eef0f4` hover light): Popovers, dialogs, slide-over drawers, and hover row tints.
- **Hairline Borders & Text Ink** (`#22242a` / `#2e313a` borders; `#f7f8f8` primary, `#a1a7b3` secondary, `#9ba1ae` muted dark text; `#1b1d22`, `#4b505c`, `#555b66` light text).

**The Semantic Color Separation Rule.** Gantt bar colors communicate schedule state exclusively (`Done`, `Overdue`, `In progress`, `Late to start`, `Not started`); never color bars by priority, assignee, or Linear team.

**The Opaque Sticky Surface Rule.** Every frozen schedule table cell must paint an opaque background (`--color-bg-primary` or blended header tint) rather than translucent alpha washes, so scrolled timeline bars and SVG dependency arrows never bleed through pinned columns.

## Typography

**Display & Body Font:** Inter (with `-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif`)
**Label/Mono Font:** JetBrains Mono (with `ui-monospace, 'SF Mono', Menlo, monospace`)

**Character:** Compact, neutral Neo-grotesque sans-serif using Inter optical alternates (`cv02`, `cv03`, `cv04`, `cv11`) and tight `-0.011em` tracking, paired with JetBrains Mono for tabular issue IDs, slug badges, durations, and sync timestamps.

### Hierarchy
- **Headline / Brand** (600, `14px`, `1.35`, `-0.011em`): App title, modal titles, and section headings (`16px`–`18px` inside slide-over headers).
- **Body / Row Title** (400–500, `13px`, `1.4`, `-0.011em`): Task titles, table cell values, menu items, and detail descriptions.
- **Bar & Ruler Label** (600, `11px`, `1.0`–`1.2`): Task bar labels, column headers (uppercase `0.04em`), issue IDs, and day-ruler numbers (`9.5px` weekday sub-labels inside `28px` columns).
- **Monospace Slug Badge** (600, `10px`, `1.2`, `0.04em`): Project and initiative slug chips sized to fit cleanly inside the `120px` `ID` column.

**The 11px Readability Floor Rule.** Interactive labels, dialog section headers, issue IDs, and bar titles stay at `11px` or larger; sub-`11px` sizing (`9.5px`–`10px`) is permitted only for day-ruler weekday sub-labels inside `28px` columns and monospace project/initiative slug badges.

## Layout

GanttSmart uses a full-viewport (`100dvh`) locked application shell: a fixed `52px` top header bar, an optional filter/breadcrumb strip above, and a single scrollable split-pane schedule container (`#gantt-export-target`) holding frozen left-side table columns (`ID`, `Issue`/`Item`, `Assignee`, `Status`, `Due`, plus optional `Start`, `Duration`, `Priority`, `Sub-issues`, `Blocked by`, `Blocks`) alongside the horizontally scrollable timeline grid.

- **Row & Bar Rhythm:** Unified `44px` row height (`ROW_HEIGHT = 44`, matching `MILESTONE_ROW_HEIGHT = 44`), `28px` bar height (`BAR_HEIGHT = 28`), and `28px` default day column width (`DEFAULT_DAY_WIDTH = 28`).
- **Narrow-Desktop Column Pinning:** On viewports `≤1215px` (such as `1024×900`), visible columns scale proportionally toward their minimums when all fit within `65%` of the viewport width (keeping an `ID` floor of `120px` in Workspace/Initiative views), falling back to `ID + Issue` pinned at `800px` and below.
- **Scale Virtualization:** Flat project schedules exceeding `60` rows window rendered `<tr>` rows with a `±15`-row overscan buffer and height-preserving spacer rows, automatically expanding synchronously for printing and PNG/PDF export.

**The Viewport-Split Rule.** Frozen schedule columns may never consume more than `65%` (`MAX_FROZEN_WIDTH_RATIO`) of the viewport width; preserve horizontal timeline breathing room first and unpin trailing columns when budgets tighten.

## Elevation & Depth

Surface hierarchy relies primarily on tonal stepping (`#08090a` canvas → `#16171b` header chrome → `#101114` elevated cards/menus) bounded by crisp `1px` hairline borders (`#22242a`, `#2e313a`). Drop shadows are reserved strictly for floating overlays (menus, popovers, slide-over drawers, and modals) and subtle edge cues on frozen columns (`2px 0 4px -1px rgba(0, 0, 0, 0.2)`).

### Shadow Vocabulary
- **Sticky Freeze Divider** (`box-shadow: 2px 0 4px -1px rgba(0, 0, 0, 0.2)`): Separates the last frozen table column from scrolled timeline content.
- **Gantt Bar Bevel** (`box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.12), 0 1px 2px rgba(0, 0, 0, 0.18)`): Adds subtle tactile separation above timeline gridlines.
- **Overlay & Modal Depth** (`box-shadow: 0 20px 25px -5px rgba(0, 0, 0, 0.35), 0 8px 10px -6px rgba(0, 0, 0, 0.25)` with `backdrop-blur-sm` scrim): Elevates popovers, drawers, and modal dialogs above the dense grid.

**The Hairline-First Rule.** Static layout containers separate via `1px` borders and subtle surface steps; never apply heavy drop shadows to table rows, headers, or inline cards at rest.

## Shapes

The geometric language is crisp and rectangular with restrained corner radii so rows, bars, and dense cells align cleanly without visual mushiness:
- **Gantt Bars & Badges:** `4px` radius (`rounded-[4px]`), diagonal `135deg` two-stop state gradient, `50%` top specular sheen, and a `3px` right-edge resize indicator revealed on hover or row focus (`opacity: 0 → 1`).
- **Buttons, Inputs & Filter Chips:** `6px` radius (`rounded-md`) on compact `28px`-tall controls; `8px` radius (`rounded-lg`) on modal and popover containers.
- **Milestones & Status Indicators:** `45°`-rotated `10px`–`12px` diamond markers for milestones (`#f59e0b` explicit, hollow/dashed for derived `~` dates); `9999px` circles exclusively for user avatars, connection dots, and health status dots.

## Components

### Buttons
- **Shape:** Subtle rectangular curve (`6px` radius) with `≥24×24px` minimum hit area.
- **Primary:** Solid Linear Indigo (`#5e6ad2`) fill, `#ffffff` text, `6px 12px` padding; darkens to `#525ec9` on hover.
- **Ghost / Header Action:** Transparent surface, `--color-text-secondary` text, `28px` height (`6px 10px` padding), `6px` gap between `14px` (`strokeWidth: 1.5`) Lucide icon and label; shifts to `--color-bg-hover` and `--color-text-primary` on hover.
- **Hover / Focus:** `150ms ease` color/background transitions and `2px` `--color-accent` `:focus-visible` outline with `2px` offset.

### Chips
- **Style:** `--color-bg-secondary` fill, `1px` `--color-border-primary` stroke, `4px` radius, `11px` semibold label (`4px 8px` padding).
- **State:** Active filter chips carry a subtle `--color-accent/15` tint and `--color-accent` text; clear buttons provide a `24×24px` hit target.

### Cards / Containers
- **Corner Style:** `8px` radius (`rounded-lg`) for modal dialogs and floating popovers; square flush panels with `1px` left border for slide-over drawers.
- **Background:** `--color-bg-card` (`#101114` dark / `#ffffff` light).
- **Shadow Strategy:** `0 20px 25px -5px rgba(0, 0, 0, 0.35)` overlay elevation over a `rgba(0, 0, 0, 0.5)` blurred backdrop.
- **Border:** `1px solid var(--color-border-secondary)`.
- **Internal Padding:** `16px` header/body rhythm (`24px` for onboarding/empty states).

### Inputs / Fields
- **Style:** `28px` height (`h-7`), `--color-bg-card` surface, `1px solid var(--color-border-primary)`, `6px` radius, `12px` text, `autoComplete="off"` and `spellCheck={false}` on search/ID fields.
- **Focus:** Suppresses default outline in favor of `2px` soft indigo ring (`box-shadow: 0 0 0 2px color-mix(in srgb, var(--color-accent) 40%, transparent)`).
- **Error / Disabled:** `--color-urgent` border and inline `role="alert"` message on validation errors; `50%` opacity and `not-allowed` cursor when disabled.

### Navigation
- **Style:** Fixed `52px` top header (`--color-bg-header`, `1px` bottom border) housing the `24×24px` brand mark, folder-style `FolderBreadcrumb` scope switcher (`Workspace / Initiative / Project`), `Sync`, `Feedback`, `Legend`, and `Account` menu. Keyboard `Tab` focus closes open menus cleanly when focus exits.

### Gantt Schedule Bar & Table Row
- **Schedule Row:** `44px` tall `<tr>` (`tabIndex={0}`), opaque sticky cells on the left, subtle `3%` accent hover tint (`4%` on focus-within), and `65%` child-cell opacity on completed (`Done`) rows restored to `100%` on hover/focus.
- **Task Bar:** `28px` tall (`BAR_HEIGHT = 28`), `135deg` state gradient, `11px` bold white label, optional sub-issue progress fill, left/right dependency connection dots, and dashed border (never reduced-opacity text) on implicit-due or read-only external bars.

## Do's and Don'ts

### Do:
- **Do** use CSS custom properties from `src/index.css` (`var(--color-*)`) so dark, light, and print themes stay synchronized.
- **Do** keep Lucide icons at `strokeWidth={1.5}` with explicit `size` and `aria-hidden="true"` when decorative (`lucideIcons.test.tsx`).
- **Do** keep all interactive buttons, filter triggers, and clear icons at `≥24×24px` with explicit `type="button"` and Title Case labels.
- **Do** keep `overscroll-behavior: contain` on scrollable `[role="dialog"]` surfaces and preserve opacity/state feedback under `prefers-reduced-motion`.

### Don't:
- **Don't** apply `opacity-*` classes onto Gantt bars containing text labels (it breaks WCAG 4.5:1 text contrast); use dashed outlines or distinct opaque state tokens instead.
- **Don't** use `transition-all`; specify explicit CSS transition properties (`color`, `background-color`, `border-color`, `box-shadow`, `opacity`, `transform`).
- **Don't** replace semantic `<button>` triggers with clickable `<div>`/`<span>` elements or omit `focus-visible` rings.
- **Don't** invent bar colors for priority or team identity—bar fill color strictly encodes schedule state.

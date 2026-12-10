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
    letterSpacing: "-0.025em"
  body:
    fontFamily: "Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif"
    fontSize: "0.8125rem"
    fontWeight: 400
    lineHeight: 1.4
    letterSpacing: "-0.011em"
  control:
    fontFamily: "Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 500
    lineHeight: 1.3
    letterSpacing: "-0.011em"
  input:
    fontFamily: "Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 400
    lineHeight: 1.3
    letterSpacing: "-0.011em"
  chip:
    fontFamily: "Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif"
    fontSize: "0.6875rem"
    fontWeight: 500
    lineHeight: 1.2
    letterSpacing: "-0.011em"
  label:
    fontFamily: "Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif"
    fontSize: "0.6875rem"
    fontWeight: 700
    lineHeight: 1.2
    letterSpacing: "0.07em"
  mono:
    fontFamily: "'JetBrains Mono', ui-monospace, 'SF Mono', Menlo, monospace"
    fontSize: "0.6875rem"
    fontWeight: 500
    lineHeight: 1.2
    letterSpacing: "0.02em"
rounded:
  sm: "4px"
  chip: "5px"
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
    typography: "{typography.control}"
    rounded: "{rounded.md}"
    padding: "6px 12px"
  button-primary-hover:
    backgroundColor: "{colors.primary-hover}"
  button-ghost:
    backgroundColor: "transparent"
    textColor: "{colors.text-secondary}"
    typography: "{typography.control}"
    rounded: "{rounded.md}"
    padding: "0 10px"
    height: "32px"
  button-ghost-hover:
    backgroundColor: "{colors.bg-hover}"
    textColor: "{colors.text-primary}"
  input-search:
    backgroundColor: "{colors.bg-card}"
    textColor: "{colors.text-primary}"
    typography: "{typography.input}"
    rounded: "{rounded.md}"
    padding: "0 8px 0 24px"
    height: "28px"
  chip-filter:
    backgroundColor: "rgba(94, 106, 210, 0.1)"
    textColor: "{colors.primary}"
    typography: "{typography.chip}"
    rounded: "{rounded.chip}"
    padding: "0 4px 0 8px"
    height: "24px"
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

# Design System: GanttSmart

<!-- impeccable:design-map -->
Name: GanttSmart
Colors: primary: primary #5e6ad2; secondary: state-done #3f7856; neutral: bg-primary #08090a; secondary: state-overdue #dc2626; secondary: state-in-progress #3062e0 (+1 more in the sidecar)
Fonts: Inter (headline, body, control, input, chip, label); JetBrains Mono (mono)
Spacing: xs 4px, sm 8px, md 12px, lg 16px, xl 24px
Radius: sm 4px, chip 5px, md 6px, lg 8px, pill 9999px
North Star: "High-density engineering schedule console"
Rules:
- The Semantic Color Separation Rule. Gantt bar colors communicate schedule state exclusively (`Done`, `Overdue`, `In progress`, `Late to start`, `Not started`); never color bars by priority, assignee, or Linear team.
- The Opaque Sticky Surface Rule. Every frozen schedule table cell must paint an opaque background (`--color-bg-primary` or blended header tint) rather than translucent alpha washes, so scrolled timeline bars and SVG dependency arrows never bleed through pinned columns.
- The 11px Readability Floor Rule. New interactive labels, issue IDs, dialog section headers, and bar titles target an `11px` minimum; sub-`11px` sizing is scoped strictly to day-ruler weekday sub-labels (`9.5px` inside `28px` columns), monospace project/initiative slug chips ...
- The Viewport-Split Rule. Frozen schedule columns may never consume more than `65%` (`MAX_FROZEN_WIDTH_RATIO`) of the viewport width; preserve horizontal timeline breathing room first and unpin trailing columns when budgets tighten.
- (+1 more)
Elevation:
- Sticky Freeze Divider: 2px 0 4px -1px rgba(0, 0, 0, 0.2)
- Gantt Bar Bevel: inset 0 1px 0 rgba(255, 255, 255, 0.12), 0 1px 2px rgba(0, 0, 0, 0.18)
- Overlay & Modal Depth: 0 20px 25px -5px rgba(0, 0, 0, 0.1), 0 8px 10px -6px rgba(0, 0, 0, 0.1)
Don't:
- Don't apply `opacity-*` classes onto Gantt bars containing text labels (it breaks WCAG 4.5:1 text contrast); use dashed outlines or distinct opaque state tokens instead.
- Don't use `transition-all`; specify explicit CSS transition properties (`color`, `background-color`, `border-color`, `box-shadow`, `opacity`, `transform`).
- Don't replace semantic `<button>` triggers with clickable `<div>`/`<span>` elements or omit `focus-visible` rings.
- Don't invent bar colors for priority or team identity—bar fill color strictly encodes schedule state.
Map: src/index.css
Full: .impeccable/design-full.md (read a section when you need its detail)

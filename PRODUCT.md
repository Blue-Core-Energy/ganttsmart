# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

- **Primary users:** Engineering leads, technical project managers, and operations coordinators at Blue Core Energy planning multi-project engineering work and hardware/software delivery in Linear.
- **Usage pattern:** Desktop-first daily planning and triage (`1024px`–`1920px+`), reviewing initiative rollups, adjusting issue timelines, checking dependency chains, and exporting schedule snapshots for internal reviews.

## Product Purpose

GanttSmart provides the interactive timeline and schedule layer on top of Blue Core Energy's Linear workspace. Success means leads can see real start/due dates, dependency conflicts, team Days Off, and project milestones in one place—and write schedule changes directly back to Linear without maintaining a separate spreadsheet or roadmap tool.

## Positioning

- **Live Linear read/write parity:** Every bar drag, `Shift+Arrow` nudge, inline date/duration/status/assignee/priority edit, milestone reschedule, and dependency connection writes directly to Linear's GraphQL API with 30-second background sync and `Ctrl/Cmd+Z` undo.
- **Workday-aware scheduling:** Issue durations and whole-bar moves count workdays while automatically skipping weekends and shared company or per-person Days Off stored in Firestore, whereas Initiatives and Projects move on calendar days.

## Operating Context

- **Authentication & Hosting:** Deployed as a single Cloud Run container behind Google Cloud Identity-Aware Proxy (IAP), restricting access to Blue Core Energy's Google Workspace domain (`bluecore.energy`), with Linear OAuth 2.0 (PKCE) tokens and shared `nonWorkDays` stored in Cloud Firestore.
- **Hierarchy & Navigation:** Folder-style breadcrumb scoping across Workspace, Initiatives, Sub-initiatives, standalone (`None`) projects, and individual Projects, preserving deep links (`?initiative=`, `?project=`, `?scope=`) across Linear OAuth.
- **Schedule Rituals:** Cross-project dependency visibility, collapsed-by-default initiative trees (`selected level - 1`) with lazy project loading, inline table editing, slide-out detail/milestone drawers, and PNG/PDF/print export for status reviews.

## Capabilities and Constraints

- **Linear Initiative Dates:** Linear Initiatives have no native `startDate` field; GanttSmart persists Initiative start dates in a structured `**GanttSmart Schedule**` block inside `initiative.content` (stripped from the DetailPanel overview).
- **Schedule State Semantics:** Bar colors exclusively represent schedule state (`Done`, `Overdue`, `In progress`, `Late to start`, `Not started`); issue priority stays in the `Priority` column rather than overloading bar colors.
- **Desktop Schedule Density:** Optimized for horizontal timelines (`day` / `week` / `month` / `quarter` zoom down to `0.5px/day`), frozen schedule columns (`ID`, `Issue`/`Item`, `Assignee`, `Status`, `Due`, plus optional `Start`, `Duration`, `Priority`, `Sub-issues`, `Blocked by`, `Blocks`), and flat project-list row virtualization above `60` rows (automatically disabled for print and PNG/PDF export).
- **External / Unscheduled Constraints:** Cross-project dependency ghost rows are read-only by default; unscheduled items live in a collapsible drawer above the chart unless scheduled.

## Brand Commitments

- **Product Name:** GanttSmart (Blue Core Energy internal engineering tool).
- **Visual Character:** Linear-native precision without decorative bloat—calm dark-first surfaces with a matching high-contrast light mode and print stylesheet.

## Evidence on Hand

- `ux/shots/` — 42 desktop Playwright screenshots across `1024×900`, `1440×900`, and `1920×1080` in dark and light themes (`npm run shots`).
- `ux/summary.md` & `ux/findings.md` — Impeccable 5-dimension UX & WCAG AA audit (`18/20` post-fix score, `0` live CDP `low-contrast` violations).
- `README.md` & `docs/` — Architecture, GCP deployment guide, and keyboard shortcut reference.
- **Absences not to fabricate:** No external marketing testimonials, public customer logos, or commercial pricing tiers exist (internal Blue Core Energy deployment).

## Product Principles

1. **Direct Manipulation Over Modal Round-Trips:** Drag bars, draw dependency lines, edit cells inline, or nudge with `Shift+Arrow` right on the schedule rather than forcing a form for routine updates.
2. **One Truth in Linear:** Never cache or fork schedule authority; read from Linear, write back to Linear, and surface optimistic changes with clear rollback and undo.
3. **Color Means Schedule Health:** Reserve bar color strictly for schedule state (`Done`, `Overdue`, `In progress`, `Late to start`, `Not started`) so schedule risk scans instantaneously across dense roadmaps.
4. **Speed at Scale:** Collapse trees at `selected level - 1`, lazy-load projects on expand, virtualize flat schedules over `60` rows, and keep initial bundle size under ratchet caps.
5. **Keyboard & Screen-Reader Parity:** Every mouse-driven schedule action—opening details, editing cells, nudging bars, resizing columns, and navigating drawers—works cleanly with the keyboard and assistive tech.

## Accessibility & Inclusion

- **Standard:** WCAG 2.1 AA contrast (`≥4.5:1` normal text, `≥3:1` UI/graphics) across both dark and light themes (`0` CDP `low-contrast` findings).
- **Interaction & Motion:** Visible `2px` `--color-accent` focus rings on all interactive controls, ≥24×24 CSS px hit targets, semantic `<button>` triggers, ARIA focus traps in modals and slide-over drawers, polite/assertive live-region status announcements, and targeted `prefers-reduced-motion` support that preserves state/opacity feedback.

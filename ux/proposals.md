# GanttSmart Subjective & Out-of-Scope UX Proposals

These items were surfaced during the `IT-260` audit and intentionally deferred from `IT-262` because they involve layout restructuring, chart information density trade-offs, visual style preferences, wording/copy changes, or new interaction flows.

---

## Proposals

### S-01 — Timeline day-ruler sub-label sizing (`8px` weekday & `10px` day numbers)
- **Location:** `src/components/GanttChart.tsx:2363-2375`
- **Screenshot:** `ux/shots/gantt-1440x900-dark.png`, `ux/shots/gantt-1024x900-light.png`
- **Proposal:** Increase default `dayWidth` slightly (e.g., `28px` → `34px`) or switch to single-letter weekday abbreviations (`W`, `T`, `F`) so day numbers and weekday sub-labels can scale up to `11px` without clipping.
- **Reason deferred:** Raising font size on `28px` columns alters horizontal timeline density and visible date span per viewport.

### S-02 — Default table width vs. `1024px` timeline breathing room
- **Location:** `src/utils/scheduleColumns.ts:30-43,230`
- **Screenshot:** `ux/shots/gantt-1024x900-light.png`, `ux/shots/gantt-1024x900-dark.png`
- **Proposal:** Consider slightly narrower default column widths on `1024px` viewports (or an automatic compact preset when `viewportWidth <= 1150`) so `Assignee`, `Status`, and `Due` can remain pinned alongside `Issue` without triggering the `onlyTaskFrozen` fallback (`788px > 665px`).
- **Reason deferred:** Layout and default column-width restructuring changes table proportions across all viewports.

### S-03 — Keyboard bar-nudging alternative for Gantt bar drags
- **Location:** `src/components/GanttRow.tsx:1934`
- **Screenshot:** `ux/shots/gantt-1440x900-dark.png`
- **Proposal:** Allow focused task rows (or a keyboard-focusable bar affordance) to nudge due/start dates by ±1 workday with keyboard shortcuts (e.g., `Shift+ArrowLeft/Right`), complementing the existing `Start`, `Due`, and `Duration` inline cell editors.
- **Reason deferred:** Introduces a new interaction flow and keyboard shortcut bindings.

### S-04 — Row virtualization (>50 items) & Gantt bar edge-grip styling
- **Location:** `src/components/GanttChart.tsx:2383-2486`, `src/index.css:171-181`
- **Screenshot:** `ux/shots/gantt-1920x1080-dark.png`, `ux/shots/gantt-1920x1080-light.png`
- **Proposal:** Virtualize table rows for large multi-project/initiative workspaces (>50 rows) and evaluate replacing `.gantt-bar::after` (`3px` dark right-edge stripe) with a subtle resize grip glyph on hover so the static bar shape reads even cleaner.
- **Reason deferred:** Architectural rendering change and subjective visual styling tweak.

### S-05 — Copy consistency, Title Case, and Onboarding tone
- **Location:** `src/components/ErrorBoundary.tsx:65`, `src/components/GanttChart.tsx:1639`, `src/components/Onboarding.tsx:10,77`, `src/pages/NotFound.tsx:8-24`
- **Screenshot:** `ux/shots/onboarding-1024x900-light.png`, `ux/shots/not-found-1440x900-dark.png`
- **Proposal:** Standardize retry wording (`Try Again` vs `Retry`), Title Case button labels (`Skip tour` → `Skip Tour`, `Go home` → `Go Home`, `Open app` → `Open App`), and replace Unicode emoji (`🎉`, `💡`) in `Onboarding.tsx` with Lucide icons matching the rest of the UI.
- **Reason deferred:** Copy, tone, and icon styling changes are subjective.

### S-06 — Dense table & bar micro-typography (`10px` IDs, `10.5px` bar labels, `9px` `sm` avatars)
- **Location:** `src/components/GanttRow.tsx:990,1941`, `src/utils/avatar.tsx:48`
- **Screenshot:** `ux/shots/gantt-1440x900-dark.png`, `ux/shots/gantt-1440x900-light.png`
- **Proposal:** Evaluate increasing `ROW_HEIGHT` (`40px` → `44px`) and `BAR_HEIGHT` (`24px` → `28px`) slightly so bar labels (`10.5px`) and issue IDs (`10px`) can reach an `11–12px` floor without cramping row padding.
- **Reason deferred:** Changes chart vertical density and visible row count per screen.

### S-07 — Author `PRODUCT.md` and `DESIGN.md`
- **Location:** Repository root (`PRODUCT.md`, `DESIGN.md`)
- **Screenshot:** `ux/shots/gantt-1440x900-dark.png`, `ux/shots/detail-panel-1440x900-dark.png`
- **Proposal:** Run `/impeccable init` and `/impeccable document` in a follow-up session to capture product commitments and design tokens in `PRODUCT.md` / `DESIGN.md`.
- **Reason deferred:** Out of scope for `IT-260`/`IT-262` per audit brief.

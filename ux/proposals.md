# GanttSmart Subjective & Out-of-Scope UX Proposals

These items were surfaced during the `IT-260` audit and intentionally deferred from `IT-262` because they involved layout restructuring, chart information density trade-offs, visual style preferences, wording/copy changes, or new interaction flows. All seven proposals (`S-01`–`S-07`) were subsequently implemented and verified in follow-up PRs.

---

## Proposals

### S-01 — Timeline day-ruler sub-label sizing (`8px` weekday & `10px` day numbers)
- **Status:** Implemented (`#184`)
- **Location:** `src/components/GanttChart.tsx`
- **Screenshot:** `ux/shots/gantt-1440x900-dark.png`, `ux/shots/gantt-1024x900-light.png`
- **Resolution:** Raised day-ruler day numbers (`10px` → `11px`) and weekday sub-labels (`8px` → `9.5px`) inside `28px` day columns without altering `DEFAULT_DAY_WIDTH = 28`.

### S-02 — Default table width vs. `1024px` timeline breathing room
- **Status:** Implemented (`#184`, refined in follow-up)
- **Location:** `src/components/GanttChart.tsx`
- **Screenshot:** `ux/shots/gantt-1024x900-light.png`, `ux/shots/gantt-1024x900-dark.png`
- **Resolution:** Added viewport-scoped proportional column compaction below `1216px` (`effectiveColWidths`) when all visible columns fit within `65%` of the viewport (with `120px` ID floor outside project scope and `108px` `Start`/`Due` floor so full dates never clip), keeping all 5 default columns pinned at `1024px` while preserving the `onlyTaskFrozen` fallback at `800px` and 1:1 pointer/keyboard column resizing.

### S-03 — Keyboard bar-nudging alternative for Gantt bar drags
- **Status:** Implemented (`#178`)
- **Location:** `src/components/GanttRow.tsx`
- **Screenshot:** `ux/shots/gantt-1440x900-dark.png`
- **Resolution:** Added `Shift+ArrowLeft` / `Shift+ArrowRight` on focused Gantt rows (outside inputs/interactive children and read-only rows) to nudge task dates by ±1 workday via `moveTaskDatesPreservingWorkdays` (issues) or calendar days via `addDays` (projects/initiatives).

### S-04 — Row virtualization (>50 items) & Gantt bar edge-grip styling
- **Status:** Implemented (`#180`, `#184`)
- **Location:** `src/components/GanttChart.tsx`, `src/index.css`
- **Screenshot:** `ux/shots/gantt-1920x1080-dark.png`, `ux/shots/gantt-1920x1080-light.png`
- **Resolution:** Virtualized flat project-scope lists `>60` rows with a `±15`-row overscan buffer, spacer rows, `aria-rowcount` / `aria-rowindex`, and synchronous `flushSync` expansion for print and PNG/PDF export; updated `.gantt-bar::after` so the 3px edge affordance reveals on hover / `:focus-within` rather than statically at rest.

### S-05 — Copy consistency, Title Case, and Onboarding tone
- **Status:** Implemented (`#179`)
- **Location:** `src/components/ErrorBoundary.tsx`, `src/components/Onboarding.tsx`, `src/pages/NotFound.tsx`
- **Screenshot:** `ux/shots/onboarding-1024x900-light.png`, `ux/shots/not-found-1440x900-dark.png`
- **Resolution:** Standardized `Retry`, `Skip Tour`, `Go Home`, and `Open App` to Title Case and replaced Onboarding's Unicode emoji (`🎉`, `💡`) with Lucide `Sparkles` and `Lightbulb` icons.

### S-06 — Dense table & bar micro-typography (`10px` IDs, `10.5px` bar labels, `9px` `sm` avatars)
- **Status:** Implemented (`#184`)
- **Location:** `src/utils/ganttLayout.ts`, `src/components/GanttRow.tsx`
- **Screenshot:** `ux/shots/gantt-1440x900-dark.png`, `ux/shots/gantt-1440x900-light.png`
- **Resolution:** Increased `ROW_HEIGHT` (`40px` → `44px`) and `BAR_HEIGHT` (`24px` → `28px`) and raised issue IDs and bar labels to `11px` while retaining `10px` monospace project/initiative slug badges so 12-character slugs fit cleanly in `120px` `ID` columns.

### S-07 — Author `PRODUCT.md` and `DESIGN.md`
- **Status:** Implemented
- **Location:** `PRODUCT.md`, `DESIGN.md`, `.impeccable/config.json`, `.impeccable/design.json`
- **Screenshot:** `ux/shots/gantt-1440x900-dark.png`, `ux/shots/detail-panel-1440x900-dark.png`
- **Resolution:** Authored `PRODUCT.md`, `.impeccable/config.json`, `DESIGN.md`, and `.impeccable/design.json` per `/impeccable init` and `/impeccable document`.

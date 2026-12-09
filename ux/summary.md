# GanttSmart UX & Accessibility Audit Summary

**Branch:** `ux/audit-fixes`
**Issues:** `IT-261` (Screenshot Harness), `IT-260` (Audit & Guidelines Review), `IT-262` (Objective Fixes), `IT-263` (Proposals & Summary)

---

## Before / After Impeccable Audit Health Score

| # | Dimension | Before | After | Key Change |
|---|---|---|---|---|
| 1 | Accessibility | 2 / 4 | **4 / 4** | Fixed all live WCAG AA contrast failures (`0` `low-contrast` findings across dark/light CDP scans plus opaque muted Done bars and high-contrast Done-row cell text), layered `*:focus-visible`, added `SlideOverShell` Tab trap, `<main>`/skip-link/`<h1>`, `role="status"`/`role="alert"` announcements, semantic cell `<button>`s, ≥24×24px targets, and targeted `prefers-reduced-motion` |
| 2 | Performance | 3 / 4 | **3 / 4** | Replaced all 8 `transition-all` rules with explicit transition properties; row virtualization (>50 items) deferred to `ux/proposals.md` (`S-04`) |
| 3 | Theming | 3 / 4 | **4 / 4** | Upgraded dark & light semantic tokens (`--color-text-muted`, `--color-text-secondary`, `--color-success`, `--color-done-due`, `--color-accent-text`, bar state tokens, and 12-color avatar palette + Unassigned) so both themes achieve ≥4.5:1 AA contrast |
| 4 | Responsive Design | 3 / 4 | **4 / 4** | Added `overscroll-behavior: contain` on scrollable `[role="dialog"]` modals/drawers, fine-pointer `overscroll-behavior: none` on `html`, and ≥24×24px interactive targets across 1024–1920px viewports |
| 5 | Implementation Integrity | 3 / 4 | **3 / 4** | Added explicit `type="button"`, typographic `…`, `autoComplete="off"` / `spellCheck={false}` on search/ID inputs, and Account menu `Tab` dismissal; `PRODUCT.md`/`DESIGN.md` deferred (`S-07`) |
| **Total** | | **14 / 20** (Good) | **18 / 20** (**Excellent**) | **+4 points across Accessibility, Theming, and Responsive Design** |

- **Implicit-Due & External Bar Contrast:** Removed `opacity-75`/`opacity-80` from implicit-due and external read-only bars (`src/components/GanttRow.tsx:1956`, keeping dashed outlines) so bar text meets >=4.5:1 contrast.

### Post-Fix Verification Evidence

- **Unit & DOM tests (`npm test`):** 89 test files, 1,188 passed (25 skipped).
- **Lint (`npm run lint`):** 0 errors, 0 warnings (`eslint . --max-warnings 0`).
- **Build & Typecheck (`npm run build && npm run build:server && npm run typecheck:e2e`):** Clean.
- **Playwright Chrome E2E (`npx playwright test --project=chrome`):** 57 / 57 passed.
- **Playwright Screenshot Harness (`npm run shots`):** 42 screenshots refreshed in `ux/shots/` across 1024×900, 1440×900, 1920×1080 in dark & light themes.
- **Live CDP `impeccable detect --cdp 9222` (1440×900 dark & light):** `low-contrast` findings dropped from **16 distinct violations/theme (1.9:1–4.47:1)** to **0**.

---

## Commits Landed

### Harness & Audit (`IT-261`, `IT-260`)
- `ff143aa` `chore(IT-261): add Playwright desktop screenshot harness and baseline captures`
- `db9548b` `docs(IT-260): record Impeccable audit and Web Interface Guidelines findings`

### Objective Fixes (`IT-262`)
- `a3b995b` `a11y(IT-262): layer base focus-visible rule and preserve focus rings (F-01)`
- `4e1f53b` `a11y(IT-262): fix WCAG AA contrast across completed rows, date ruler, and bar tokens (F-02)`
- `21e53db` `a11y(IT-262): darken avatar background palette for WCAG AA contrast (F-03)`
- `251956e` `a11y(IT-262): add Tab focus trap to SlideOverShell (F-04)`
- `0115463` `a11y(IT-262): add type='button' and aria-label to DetailPanel dependency remove button (F-05)`
- `eb8dcaa` `a11y(IT-262): add main landmarks, skip link, and heading hierarchy (F-06)`
- `958fbf9` `a11y(IT-262): announce async loading, error, and form validation states (F-07)`
- `a8d943a` `test(IT-262): align filters-views color assertions with WCAG AA tokens (F-02)`
- `33e79d4` `a11y(IT-262): expand interactive targets to >= 24x24 CSS px (F-08)`
- `650863f` `a11y(IT-262): move inline cell click handlers onto semantic buttons (F-09)`
- `1b1a562` `a11y(IT-262): replace global reduced-motion kill with targeted motion alternatives (F-10)`
- `70afb94` `fix(IT-262): add explicit type='button' on non-submit buttons (F-11)`
- `5e9e124` `fix(IT-262): contain overscroll in dialogs and suppress page rubber-band on fine pointers (F-12)`
- `079db0e` `perf(IT-262): replace transition-all with explicit transition properties (F-13)`
- `f2b0abc` `fix(IT-262): use typographic ellipsis in loading and placeholder copy (F-14)`
- `86be621` `a11y(IT-262): close Header account menu when tabbing outside (F-15)`
- `8f309ef` `a11y(IT-262): raise sub-11px dialog/legend/filter section labels to 11px (F-16)`
- `823403b` `fix(IT-262): disable autocomplete and spellcheck on search and issue-ID inputs (F-17)`
- `3fb0ea9` `perf(IT-262): consolidate focus/skip-link CSS rules and tighten bundle`
- `51fc71d` `test(IT-262): match avatar inside semantic assignee button (F-09)`
- `39c34cb` `chore(IT-262): refresh screenshots after objective UX and accessibility fixes`

---

## Reverted Findings

None. All 17 objective findings (`F-01`–`F-17`) landed cleanly and passed unit, lint, build, E2E, and visual screenshot checks.

---

## Deferred Items & Cross-References

- **Subjective / Out-of-Scope UX Proposals (`ux/proposals.md`):** `S-01` through `S-07` subsequently implemented across follow-up PRs `#178` (`S-03`), `#179` (`S-05`), `#180` (`S-04` bar edge stripe & review follow-ups), `#184` (`S-01`, `S-02`, `S-04` row virtualization, `S-06`), and `S-07` (`PRODUCT.md`, `DESIGN.md`, `.impeccable/`, and refreshed `ux/shots/`).
- **Closed Pre-Audit Issues Cross-Checked:**
  - `IT-249` (*Modal focus trapping & Escape phase*, Duplicate of `IT-216`): `ModalDialog` focus trap confirmed intact; remaining drawer gap in `SlideOverShell` resolved in `F-04`.
  - `IT-252` (*ColumnFilterPopover range DayPicker focus ring*, Duplicate of `IT-222`): `DAY_PICKER_RANGE_CLASSNAMES` focus ring confirmed intact; remaining prev/next button target size resolved in `F-08`.

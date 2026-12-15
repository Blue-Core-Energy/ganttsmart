# Multi-User Schedule Comment Chains — Feature Spec & Implementation Guide

**Date:** 2026-12-15
**Owner:** Andrew (Bluecore Energy)
**Anchor Issue:** `IT-302` (*Can't move item forward on calendar*)
**Status:** Implemented (v2)

---

## 1. Problem Statement & Root Cause

GanttSmart persists each Linear **Issue**'s **Schedule** (`startDate` and `dueDate`) in a dedicated `**GanttSmart Schedule**` **Schedule Comment** on the issue, while mirroring `dueDate` to Linear's native `dueDate` field (`src/api/linear/mutations.ts` → `writeIssueSchedule`, `src/api/linear/scheduleMarkdown.ts`).

Linear enforces author-only edit and delete permissions on comments: `commentUpdate` and `commentDelete` fail with `Cannot modify Comment` (`FORBIDDEN`) when invoked by any user other than the comment's original author.

When User B drags, nudges (`Shift+Arrow`), inline-edits, or triggers a **Dependency** cascade across an **Issue** whose latest `**GanttSmart Schedule**` comment was created by User A (for example, Nate Jones cascading `ENG-30` → `ENG-32` where `ENG-32`'s schedule comment was authored by Andrew Phillips):

1. `writeIssueSchedule` calls `commentUpdate` on User A's comment.
2. Linear rejects `commentUpdate` with `Cannot modify Comment`.
3. `syncCascadeBatch` / `runOptimisticMutation` surfaces `Failed to update schedule: Cannot modify Comment` and rolls back the UI—while any `issueUpdate` (`dueDate`) already sent for the failing issue remains mutated in Linear.

---

## 2. Design Goals & Product Decisions

1. **Multi-user collaboration without permission errors:** Any workspace member authorized to comment on a Linear **Issue** can update or clear its **Schedule** in GanttSmart, regardless of who wrote earlier schedule comments.
2. **Single clean thread in Linear (`Option 2 — Hybrid Comment Chain`):**
   - Keep all schedule updates for an **Issue** inside **one** Linear comment thread (`parentId` pointing to the thread's root `**GanttSmart Schedule**` comment).
   - **Update own latest in place:** When the authenticated `viewer` authored the latest valid schedule comment (`existing.userId === viewerId`), update it silently in place via `commentUpdate` so consecutive adjustments or `Shift+Arrow` nudges do not spam replies or Linear inbox notifications.
   - **Reply in chain on cross-user edits:** When another user (or a deleted/bot actor) authored the latest schedule comment, create a reply (`commentCreate` with `parentId: rootId`). That reply becomes the new latest comment in the thread (now owned by the acting user for their own subsequent edits). Thread participants (such as the root author) receive standard Linear reply notifications on cross-user updates.
3. **Minimal complexity growth:** Keep `SCHEDULE_COMMENTS_QUERY` (batched across 25 issues) and `ISSUE_BY_IDENTIFIER_QUERY` lightweight—adding only the scalar `editedAt` field (`+50` complexity per 25-issue batch, well under the `1,500` per-request budget and `10,000` Linear limit). Fetch `viewer { id }`, `parentId`, `user { id }`, and `children(first: 1) { nodes { id } }` only in `ISSUE_SCHEDULE_QUERY` during single-issue writes.
4. **Clean schedule clearing across shared threads:** Support an explicit `schedule: cleared` **Schedule Comment** body (avoiding `status`/`unscheduled` terminology overload per `GLOSSARY.md`) so clearing dates on a shared thread overrides older dated comments without deleting another user's comment or human replies.
5. **No partial-write drift on deterministic failures:** If a later step in `writeIssueSchedule` fails with a definitive rejection (`LinearRequestFailed`, including `success: false`) after `writeIssueSchedule` already updated `issue.dueDate` or stripped a legacy `start:` line from `issue.description`, best-effort restore the resolved prior `dueDate` (`current.dueDate`) and `description` before rethrowing. Do **not** roll back on transient/network/rate-limit/auth errors where a non-retryable `commentCreate` may have succeeded on Linear's side.

---

## 3. Data Format, Glossary & GraphQL Queries

### 3.1 `GLOSSARY.md` Addition

Add a **Schedule Comment** term under `### Scheduling` in `GLOSSARY.md`:

- **Schedule Comment**: The `**GanttSmart Schedule**` comment (and any follow-up replies in its thread) used to store an **Issue**'s start date and **Due Date** in Linear, or `schedule: cleared` when an Issue's explicit dates are removed in a shared thread.

### 3.2 `editedAt`-Based Ordering & Complexity (`src/api/linear/scheduleMarkdown.ts`, `src/api/linear/queries.ts`)

Linear's `Comment.updatedAt` tracks "last meaningful update" (which can advance on thread state changes such as resolving a thread), whereas `Comment.editedAt` records *"the time the comment was last edited by its author; null if the comment has not been edited since creation."*

- **Read field set (`SCHEDULE_COMMENTS_FIELDS`):** Add scalar `editedAt` while keeping the `comments(first: 20, orderBy: updatedAt, filter: { body: { containsIgnoreCase: "GanttSmart schedule" } })` prefix intact (required by the query-filter test in `src/api/linear.test.ts`):
  ```graphql
  comments(first: ${SCHEDULE_COMMENTS_PER_ISSUE}, orderBy: updatedAt, filter: { body: { containsIgnoreCase: "${SCHEDULE_COMMENT_FILTER}" } }) {
    nodes { id body createdAt updatedAt editedAt }
  }
  ```
- **Write field set (`SCHEDULE_COMMENTS_WITH_AUTHOR_FIELDS`):** Used only by `ISSUE_SCHEDULE_QUERY`:
  ```graphql
  comments(first: ${SCHEDULE_COMMENTS_PER_ISSUE}, orderBy: updatedAt, filter: { body: { containsIgnoreCase: "${SCHEDULE_COMMENT_FILTER}" } }) {
    nodes { id body createdAt updatedAt editedAt parentId user { id } children(first: 1) { nodes { id } } }
  }
  ```
- **`ISSUE_SCHEDULE_QUERY`:**
  ```graphql
  query IssueSchedule($id: String!) {
    viewer { id }
    issue(id: $id) {
      description
      dueDate
      updatedAt
      ${SCHEDULE_COMMENTS_WITH_AUTHOR_FIELDS}
    }
  }
  ```
  - **Complexity check:** `ISSUE_SCHEDULE_QUERY` complexity is `~100`, far below the `< 500` assertion in `src/api/linear.test.ts` and Linear's `10,000` limit.
  - **Why scalar `parentId` matters:** Linear comment threads are 1 level deep—every reply's `parentId` points directly to the thread's root comment UUID (`null` on the root itself). Even if a long-lived issue accumulates more than 20 schedule replies and the root comment falls outside the `first: 20` window, `latest.parentId ?? latest.id` still resolves the exact root comment UUID without an extra query.
- **Timestamp selection (`effectiveCommentTime`):**
  - When `editedAt !== undefined` (real Linear responses including `editedAt: null`), compare `editedAt ?? createdAt`.
  - When `editedAt === undefined` (legacy mocks/fixtures that omit `editedAt`), fall back to `updatedAt || createdAt`.
  - Use the same rule in both `pickScheduleComment` (preserving single-pass `>=` tie-breaking) and `resolveIssueSchedule`'s `commentStamp` comparison against `issueUpdatedAt`.

### 3.3 `schedule: cleared` Tombstone Format (`src/api/linear/scheduleMarkdown.ts`)

Extend `formatScheduleComment` and `parseScheduleComment`:

- **Format when both dates are cleared (`!startDate && !dueDate`):**
  ```markdown
  **GanttSmart Schedule**
  schedule: cleared
  ```
- **Parsing (`parseScheduleComment`):**
  - If the comment starts with `SCHEDULE_HEADING_RE` and has at least one valid `start:` or `end:`/`due:` date, return `{ startDate, endDate }` as today.
  - Else if it starts with `SCHEDULE_HEADING_RE` and contains a `schedule: cleared` line (`^[ \t>*-]*schedule[ \t]*:[ \t]*cleared[ \t*]*$/im`, after unescaping `\\(?=[-_*])`), return `{ startDate: null, endDate: null }`.
  - Else return `null` (unrelated or malformed comments are still ignored).
- **Precedence (`resolveIssueSchedule`):**
  - When the newest schedule comment is `schedule: cleared`, `comment.startDate` and `comment.endDate` are both `null`, so `resolveIssueSchedule` yields to any legacy `description` tag (which `writeIssueSchedule` strips on explicit clear) and any native `dueDate` (which `writeIssueSchedule` sets to `null` on explicit clear, while allowing any native `dueDate` in Linear to remain authoritative).

### 3.4 `ScheduleCommentNode`, `ParsedScheduleComment`, and `parseScheduleComments`

Keep all new fields **optional** (and omit unknown keys rather than assigning `undefined`) so `exactOptionalPropertyTypes` in `tsconfig.app.json` and `tsconfig.e2e.json` remains satisfied for existing fixtures:

```ts
export interface ScheduleCommentNode {
  id: string;
  body: string | null;
  createdAt?: string | null;
  updatedAt?: string | null;
  editedAt?: string | null;
  parentId?: string | null;
  user?: { id?: string | null } | null;
  children?: { nodes?: Array<{ id?: string | null }> } | null;
}

export interface ParsedScheduleComment {
  id: string;
  startDate: string | null;
  endDate: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  editedAt?: string | null;
  parentId?: string | null;
  /** Omitted when the query/mock did not select `user`; `null` when Linear returned `user: null` (deleted user or bot). */
  userId?: string | null;
  hasChildren?: boolean;
}
```

- Export `parseScheduleComments(comments: ScheduleCommentNode[]): ParsedScheduleComment[]` as a plain filter/map over valid schedule comments, and keep `pickScheduleComment` as a single-pass max over `parseScheduleComments` using `effectiveCommentTime` and `>=` tie-breaking.

---

## 4. Error Classification (`src/api/linear/errors.ts`, `src/api/linear/client.ts`)

1. Extend `GraphQLErrorItem.extensions`:
   ```ts
   export interface GraphQLErrorItem {
     message?: string;
     extensions?: { code?: string; type?: string; statusCode?: number };
   }
   ```
2. Extend `LinearRequestFailed` with optional `readonly code?: string`, populated in `classifyLinearGraphQLError` from `errors[0]?.extensions?.code ?? errors[0]?.extensions?.type` and `errors[0]?.extensions?.statusCode`.
3. Add `isCommentPermissionError(error: unknown): boolean` (and re-export it from `src/api/linear/client.ts` and `src/api/linear.ts`):
   - Returns `true` when `error instanceof LinearRequestFailed` and either:
     - `error.code?.toUpperCase() === 'FORBIDDEN'`
     - `/cannot\s+(?:modify|edit|update|delete)\s+comment/i.test(error.message)`
   - Intentionally avoids blindly matching raw HTTP `403` without GraphQL context (so unrelated proxy/origin 403s do not trigger fallback comment creation).
4. Also add helper `isCommentMissingError(error: unknown): boolean` matching `error instanceof LinearRequestFailed` with `/entity not found|comment.*not found/i.test(error.message)` for stale `commentUpdate` targets deleted between read and write.

---

## 5. Hybrid Thread Write Pipeline (`src/api/linear/mutations.ts`)

### 5.1 Ownership & Thread Root Resolution

In `writeIssueSchedule(issueId, patch)`:

1. Parse `validComments = parseScheduleComments(issue.comments?.nodes ?? [])` and `existing = pickScheduleComment(issue.comments?.nodes ?? [])`.
2. Determine `rootId = existing ? (existing.parentId ?? existing.id) : null`.
3. Determine `viewerId = data.viewer?.id ?? null`.
4. Classify ownership of `existing`:
   - `'own'` if `viewerId !== null && 'userId' in existing && existing.userId === viewerId`
   - `'other'` if `viewerId !== null && 'userId' in existing && existing.userId !== viewerId`
   - `'unknown'` otherwise (e.g., `viewerId` is null or `existing` omitted `userId`).

### 5.2 Comment Creation with Existing Mutation Variable Shape

Keep the exact top-level GraphQL variable shape expected by all unit and E2E mocks:

- **Root comment (`parentId === null`):**
  ```graphql
  mutation($issueId: String!, $body: String!) {
    commentCreate(input: { issueId: $issueId, body: $body }) {
      success
    }
  }
  ```
  Variables: `{ issueId, body }` (`{ retryable: false }`).
- **Thread reply (`parentId !== null`):**
  ```graphql
  mutation($issueId: String!, $body: String!, $parentId: String!) {
    commentCreate(input: { issueId: $issueId, body: $body, parentId: $parentId }) {
      success
    }
  }
  ```
  Variables: `{ issueId, body, parentId }` (`{ retryable: false }`).
- **Parent fallback (`createScheduleComment`):** If `parentId` was supplied and `commentCreate` throws a `LinearRequestFailed` indicating an invalid, deleted, inline-anchored, or non-replyable parent (`/parent|entity not found|comment.*not found|synced|inline/i.test(err.message)`), retry once as a fresh root comment without `parentId` (`{ retryable: false }`). Network, timeout, transient, rate-limit, and auth errors are never retried.

### 5.3 Write Branches

After applying `issueUpdate` for `dueDate` (when `patch.dueDate !== undefined`) and stripping any legacy `start:` tag from `issue.description` (when `patch.startDate === null` and `parseStartDate(issue.description)` matches):

1. **Skip redundant comment writes:**
   - If `existing` exists, `(nextStartDate || nextDueDate)` is non-empty, `existing.startDate === nextStartDate`, and `existing.endDate === nextDueDate`: skip the comment mutation (avoids adding duplicate cross-user replies on no-op cascades while still ensuring any `issueUpdate` for `dueDate` matches `existing.endDate`).
2. **Setting or updating dates (`nextStartDate || nextDueDate`):**
   - **No `existing` comment (`!existing`):**
     - Call `createScheduleComment(issueId, body, null)` only when `nextStartDate || patch.dueDate` (preserving existing behavior where clearing a legacy-only `start:` tag without `dueDate` does not create a new schedule comment).
   - **`existing` is `'other'`:**
     - Skip `commentUpdate` and call `createScheduleComment(issueId, body, rootId)` directly.
   - **`existing` is `'own'` or `'unknown'`:**
     - Call `commentUpdate(existing.id, body)`.
     - If it throws `isCommentPermissionError(err)`, fall back to `createScheduleComment(issueId, body, rootId)`.
     - If it throws `isCommentMissingError(err)`, fall back to `createScheduleComment(issueId, body, existing.parentId ?? null)`.
3. **Clearing both dates (`!nextStartDate && !nextDueDate`):**
   - If `!existing` or (`existing.startDate === null && existing.endDate === null`): no comment mutation needed.
   - Determine if deleting in place is safe:
     - `canDeleteSingle = validComments.length === 1 && !existing.parentId && !existing.hasChildren && ownership !== 'other'`
     - Deleting is skipped whenever other schedule comments exist in the thread, `existing` is a reply (`parentId` set), or the root has replies (`children` non-empty, protecting human discussion from cascading deletion).
   - If `canDeleteSingle`:
     - Call `commentDelete(existing.id)`.
     - If it throws `isCommentPermissionError(err)`, fall back to `createScheduleComment(issueId, formatScheduleComment({ startDate: null, dueDate: null }), rootId)`.
     - If it throws `isCommentMissingError(err)` (e.g., a retried delete after the first attempt succeeded), treat it as already deleted instead of rolling back `dueDate`.
   - Otherwise:
     - Let `clearedBody = formatScheduleComment({ startDate: null, dueDate: null })`.
     - If `ownership === 'other'`, call `createScheduleComment(issueId, clearedBody, rootId)`.
     - Else (`'own'` or `'unknown'`), call `commentUpdate(existing.id, clearedBody)`, falling back to `createScheduleComment(issueId, clearedBody, rootId)` on `isCommentPermissionError(err)` (or `existing.parentId ?? null` on `isCommentMissingError(err)`).

### 5.4 Partial-Write Rollback

1. Before any `issueUpdate`, snapshot:
   - `rollbackDueDate = current.dueDate` (the resolved schedule due date—**not** raw `issue.dueDate`—so a rollback write that bumps `issue.updatedAt` preserves what `resolveIssueSchedule` previously showed instead of flipping to a stale raw field).
   - `rollbackDescription = issue.description ?? null`
   - Track `dueDateWritten = false` and `descriptionWritten = false`, setting each to `true` only after its `confirmMutation` / `scalarUpdate` resolves.
2. Wrap everything after the `dueDate` `issueUpdate` (both the optional `description` strip and the comment mutation block) in `try { ... } catch (err) { ... }`.
3. In `catch (err)`:
   - **Only roll back when `err instanceof LinearRequestFailed`** (deterministic GraphQL / 4xx rejection, including `success: false`). Do **not** roll back on `LinearAuthExpired`, `LinearRateLimited`, `LinearTransient`, `AbortError`, or network `TypeError`—since `commentCreate` runs with `retryable: false`, a dropped response or 502 may mean Linear created the comment, and rolling back `dueDate` would leave a newer comment paired with a reverted `dueDate`.
   - Best-effort restore:
     - If `dueDateWritten`, update `dueDate` back to `rollbackDueDate` using the exact existing two mutation shapes (`$dueDate: TimelessDate!` when non-null, literal `dueDate: null` when null, so test mocks inspecting `query.includes('dueDate: null')` remain compatible).
     - If `descriptionWritten`, restore `description` to `rollbackDescription ?? ''`.
     - Swallow any rollback failure so the original `err` is always rethrown untouched.

---

## 6. Test Plan & Verification

### 6.1 Test Infrastructure (`e2e/helpers/scheduleMock.ts`, `e2e/helpers/mockLinear.ts`)
- **`e2e/helpers/scheduleMock.ts`:**
  - Match `IssueSchedule` **before** the generic `query.includes('viewer')` check (so `IssueSchedule` queries containing `viewer { id }` route to `IssueSchedule` rather than the standalone `viewer` handler).
  - Include `viewer: state.viewer` in the `IssueSchedule` response and optional `parentId`, `editedAt`, `user`, and `children: { nodes: [] }` on mocked comments.
  - Support `parentId` and `user: state.viewer ? { id: state.viewer.id } : null` in `commentCreate`.
- **`e2e/helpers/mockLinear.ts`:**
  - Support `parentId`, `editedAt`, and `user` on `mockLinearIssues` schedule comments (with `parentId` recorded on `commentCreate`).

### 6.2 Unit Tests (`src/api/linear.test.ts`)
- `parseScheduleComment` / `formatScheduleComment` / `pickScheduleComment` / `resolveIssueSchedule`:
  - `schedule: cleared` round-trips, overrides an earlier dated comment in the thread, and yields to any native `dueDate` (both newer `dueDate` and when no `issueUpdatedAt` makes it stale).
  - `editedAt ?? createdAt` prevents a `updatedAt`-only bump (e.g., resolving a root thread) from resurrecting an older root comment, while preserving `updatedAt` fallback when `editedAt` is omitted.
- `classifyLinearGraphQLError` / `isCommentPermissionError`:
  - Matches `"Cannot modify Comment"` and `FORBIDDEN` extension code/type; does not match unrelated errors or bare HTTP 403s without GraphQL context.
- `writeIssueSchedule`:
  - Latest comment authored by another user → calls `commentCreate` with `parentId: rootId` and does not call `commentUpdate`.
  - Reply-chain root resolution → when latest comment has `parentId: 'root-1'`, subsequent cross-user reply uses `parentId: 'root-1'` (not the reply's ID).
  - Subsequent edit by the new author updates their own reply in place via `commentUpdate`.
  - Skips redundant `commentCreate` / `commentUpdate` when comment dates already match and no `issueUpdate` occurred.
  - Unknown ownership (`viewer` or `user` absent) → tries `commentUpdate`, falls back to `commentCreate` with `parentId: rootId` on `"Cannot modify Comment"`.
  - Invalid/deleted/inline parent on `commentCreate` → falls back once to root `commentCreate` without `parentId`.
  - Deleted comment on `commentUpdate` (`Entity not found`) → falls back to `commentCreate`.
  - Clearing dates:
    - Single own comment with no replies → `commentDelete` as before.
    - Single own comment with non-schedule child replies (`children.nodes` non-empty) → updates in place with `schedule: cleared` instead of deleting the thread.
    - Multi-comment thread or other user's comment → writes `schedule: cleared` (in place if own, or reply if other).
    - Already `schedule: cleared` → no-op.
  - Partial-write rollback:
    - When `commentCreate` / `commentUpdate` or `description` strip fails with `LinearRequestFailed` after `issueUpdate` (`dueDate` or `description`), restores resolved `current.dueDate` and/or `description` before rejecting.
    - Does **not** roll back `dueDate` on `LinearTransient` or network `TypeError`.

### 6.3 End-to-End Test (`e2e/dependencies-subtasks.spec.ts`)
- Reproduce **IT-302**: project with a dependency chain where a downstream issue's `**GanttSmart Schedule**` comment is authored by another user (`user: { id: 'usr-other' }`), and `commentUpdate` fulfills with HTTP 200 `{ errors: [{ message: 'Cannot modify Comment', extensions: { code: 'FORBIDDEN', statusCode: 403 } }] }` for non-owned comments.
- Drag the upstream bar forward (triggering cascade) and verify:
  - No error toast appears and the bars stay at their moved dates.
  - Downstream issue receives a `commentCreate` reply with `parentId` equal to the existing comment's root ID and the cascaded dates.
  - Dragging again updates the newly created reply in place via `commentUpdate`.

### 6.4 Verification Commands
- `npm test`
- `npm run lint`
- `npm run build`
- `npm run typecheck:e2e`
- `npx playwright test e2e/inline-editing.spec.ts e2e/dependencies-subtasks.spec.ts e2e/timeline-zoom-drag.spec.ts`

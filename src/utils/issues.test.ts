import { describe, expect, it } from 'vitest';
import { makeTask } from '@/test/factories';
import { isIgnoredIssueState, isIgnoredTask } from './issues';

describe('isIgnoredIssueState', () => {
  it('ignores issues with canceledAt timestamp set', () => {
    expect(isIgnoredIssueState({ name: 'Todo', type: 'unstarted' }, '2026-11-01T00:00:00Z')).toBe(true);
    expect(isIgnoredIssueState(null, '2026-11-01T00:00:00Z')).toBe(true);
  });

  it('ignores Linear canceled and duplicate workflow state types', () => {
    expect(isIgnoredIssueState({ name: 'Canceled', type: 'canceled' })).toBe(true);
    expect(isIgnoredIssueState({ name: 'Rejected', type: 'canceled' })).toBe(true);
    expect(isIgnoredIssueState({ name: 'Obsolete', type: 'canceled' })).toBe(true);
    expect(isIgnoredIssueState({ name: 'Duplicate', type: 'duplicate' })).toBe(true);
    expect(isIgnoredIssueState({ name: 'Dup', type: 'DUPLICATE' })).toBe(true);
    expect(isIgnoredIssueState({ name: 'Cancelled', type: 'cancelled' })).toBe(true);
  });

  it('ignores custom states named Duplicate or Canceled/Cancelled regardless of type', () => {
    expect(isIgnoredIssueState({ name: 'Duplicate', type: 'backlog' })).toBe(true);
    expect(isIgnoredIssueState({ name: ' duplicate ', type: 'unstarted' })).toBe(true);
    expect(isIgnoredIssueState({ name: 'Canceled', type: 'unstarted' })).toBe(true);
    expect(isIgnoredIssueState({ name: 'Cancelled', type: 'backlog' })).toBe(true);
  });

  it('keeps active and completed workflow states', () => {
    expect(isIgnoredIssueState({ name: 'Triage', type: 'triage' }, null)).toBe(false);
    expect(isIgnoredIssueState({ name: 'Backlog', type: 'backlog' }, null)).toBe(false);
    expect(isIgnoredIssueState({ name: 'Todo', type: 'unstarted' }, null)).toBe(false);
    expect(isIgnoredIssueState({ name: 'In Progress', type: 'started' }, null)).toBe(false);
    expect(isIgnoredIssueState({ name: 'Done', type: 'completed' }, null)).toBe(false);
    expect(isIgnoredIssueState({ name: 'Deduplicate pipeline', type: 'started' }, null)).toBe(false);
    expect(isIgnoredIssueState(null, null)).toBe(false);
    expect(isIgnoredIssueState(undefined, undefined)).toBe(false);
  });
});

describe('isIgnoredTask', () => {
  it('detects duplicate and canceled tasks from status and statusType', () => {
    expect(isIgnoredTask(makeTask({ status: 'Duplicate', statusType: 'duplicate' }))).toBe(true);
    expect(isIgnoredTask(makeTask({ status: 'Duplicate', statusType: 'canceled' }))).toBe(true);
    expect(isIgnoredTask(makeTask({ status: 'Duplicate', statusType: 'backlog' }))).toBe(true);
    expect(isIgnoredTask(makeTask({ status: 'Rejected', statusType: 'canceled' }))).toBe(true);
    expect(isIgnoredTask(makeTask({ status: 'In Progress', statusType: 'started' }))).toBe(false);
  });
});

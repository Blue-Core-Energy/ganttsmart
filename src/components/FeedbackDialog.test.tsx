// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import FeedbackDialog from './FeedbackDialog';

const { createFeedbackIssueMock } = vi.hoisted(() => ({
  createFeedbackIssueMock: vi.fn(),
}));

vi.mock('@/api/linear', () => ({
  createFeedbackIssue: createFeedbackIssueMock,
  FeedbackTargetNotFoundError: class FeedbackTargetNotFoundError extends Error {},
}));

describe('FeedbackDialog backdrop, unsaved text protection, and tabs accessibility', () => {
  let container: HTMLDivElement | null = null;
  let root: Root | null = null;

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    createFeedbackIssueMock.mockReset();
  });

  afterEach(async () => {
    await act(async () => {
      await Promise.resolve();
      root?.unmount();
    });
    root = null;
    container?.remove();
    container = null;
    vi.unstubAllGlobals();
  });

  function setInputValue(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Reflect.set(proto, 'value', value, el);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }

  it('ignores text-selection drag-outs from inside the dialog onto the backdrop', async () => {
    const onClose = vi.fn();
    await act(async () => {
      await Promise.resolve();
      root?.render(<FeedbackDialog initialType="feature" onClose={onClose} />);
    });

    const backdrop = container?.querySelector<HTMLElement>('[data-dialog-backdrop="feedback"]') ?? null;
    const titleInput = container?.querySelector<HTMLInputElement>('#feedback-title') ?? null;
    expect(backdrop).not.toBeNull();
    expect(titleInput).not.toBeNull();
    if (!backdrop || !titleInput) return;

    // Simulate mousedown inside the dialog input, dragging out, and releasing/clicking on backdrop
    await act(async () => {
      await Promise.resolve();
      titleInput.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      backdrop.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
      backdrop.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(onClose).not.toHaveBeenCalled();

    // Direct mousedown + click on backdrop closes when form is clean
    await act(async () => {
      await Promise.resolve();
      backdrop.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      backdrop.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
      backdrop.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('confirms before discarding unsaved title or description text on Escape, backdrop click, close button, and Cancel', async () => {
    const onClose = vi.fn();
    await act(async () => {
      await Promise.resolve();
      root?.render(<FeedbackDialog initialType="feature" onClose={onClose} />);
    });

    const titleInput = container?.querySelector<HTMLInputElement>('#feedback-title') ?? null;
    expect(titleInput).not.toBeNull();
    if (!titleInput) return;
    await act(async () => {
      await Promise.resolve();
      setInputValue(titleInput, 'Unsaved title');
    });

    // 1. Escape prompts confirmation instead of closing
    await act(async () => {
      await Promise.resolve();
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    });
    expect(onClose).not.toHaveBeenCalled();
    expect(container?.querySelector('[data-testid="feedback-discard-confirm"]')).not.toBeNull();

    // Clicking "Keep editing" dismisses confirmation
    const keepBtn = Array.from(container?.querySelectorAll('button') ?? []).find(
      (b) => b.textContent === 'Keep editing',
    );
    expect(keepBtn).toBeDefined();
    await act(async () => {
      await Promise.resolve();
      keepBtn?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(container?.querySelector('[data-testid="feedback-discard-confirm"]')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();

    // 2. Backdrop click prompts confirmation
    const backdrop = container?.querySelector<HTMLElement>('[data-dialog-backdrop="feedback"]') ?? null;
    expect(backdrop).not.toBeNull();
    await act(async () => {
      await Promise.resolve();
      backdrop?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      backdrop?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(onClose).not.toHaveBeenCalled();
    expect(container?.querySelector('[data-testid="feedback-discard-confirm"]')).not.toBeNull();

    // Pressing Escape on the confirmation prompt returns to editing without closing
    await act(async () => {
      await Promise.resolve();
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    });
    expect(container?.querySelector('[data-testid="feedback-discard-confirm"]')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();

    // 3. Close button prompts confirmation, then "Discard" closes
    const closeBtn = container?.querySelector<HTMLButtonElement>('button[aria-label="Close feedback dialog"]') ?? null;
    expect(closeBtn).not.toBeNull();
    await act(async () => {
      await Promise.resolve();
      closeBtn?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(onClose).not.toHaveBeenCalled();
    expect(container?.querySelector('[data-testid="feedback-discard-confirm"]')).not.toBeNull();

    const discardBtn = Array.from(container?.querySelectorAll('button') ?? []).find((b) => b.textContent === 'Discard');
    expect(discardBtn).toBeDefined();
    await act(async () => {
      await Promise.resolve();
      discardBtn?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('also protects unsaved description fields when title is empty and closes without prompting after submit', async () => {
    const onClose = vi.fn();
    createFeedbackIssueMock.mockResolvedValue({
      id: 'issue-1',
      identifier: 'IT-999',
      title: 'Bug report title',
      url: 'https://linear.app/bluecoreenergy/issue/IT-999',
    });

    await act(async () => {
      await Promise.resolve();
      root?.render(<FeedbackDialog initialType="bug" onClose={onClose} />);
    });

    const whatHappened = container?.querySelector<HTMLTextAreaElement>('#feedback-happened') ?? null;
    expect(whatHappened).not.toBeNull();
    if (!whatHappened) return;
    await act(async () => {
      await Promise.resolve();
      setInputValue(whatHappened, 'Something broke');
    });

    const cancelBtn = Array.from(container?.querySelectorAll('button') ?? []).find((b) => b.textContent === 'Cancel');
    expect(cancelBtn).toBeDefined();
    await act(async () => {
      await Promise.resolve();
      cancelBtn?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(onClose).not.toHaveBeenCalled();
    expect(container?.querySelector('[data-testid="feedback-discard-confirm"]')).not.toBeNull();

    // Fill title and submit
    const titleInput = container?.querySelector<HTMLInputElement>('#feedback-title') ?? null;
    expect(titleInput).not.toBeNull();
    if (!titleInput) return;
    await act(async () => {
      await Promise.resolve();
      setInputValue(titleInput, 'Bug report title');
    });
    const form = container?.querySelector('form') ?? null;
    expect(form).not.toBeNull();
    await act(async () => {
      await Promise.resolve();
      form?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(container?.textContent).toContain('IT-999');

    // Escape after submission closes immediately without confirmation
    await act(async () => {
      await Promise.resolve();
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('wires aria-controls, role="tabpanel", and ArrowLeft/ArrowRight tab switching', async () => {
    await act(async () => {
      await Promise.resolve();
      root?.render(<FeedbackDialog initialType="feature" projectName="Alpha" onClose={vi.fn()} />);
    });

    const tabs = Array.from(container?.querySelectorAll<HTMLButtonElement>('[role="tab"]') ?? []);
    expect(tabs).toHaveLength(2);
    const [featureTab, bugTab] = tabs;
    expect(featureTab).toBeDefined();
    expect(bugTab).toBeDefined();
    if (!featureTab || !bugTab) return;

    const panel = container?.querySelector<HTMLElement>('[role="tabpanel"]') ?? null;
    expect(panel).not.toBeNull();
    if (!panel) return;
    expect(featureTab.getAttribute('aria-controls')).toBe(panel.id);
    expect(bugTab.getAttribute('aria-controls')).toBe(panel.id);
    expect(panel.getAttribute('aria-labelledby')).toBe(featureTab.id);
    expect(featureTab.getAttribute('aria-selected')).toBe('true');
    expect(bugTab.getAttribute('aria-selected')).toBe('false');

    // Focus tab and press ArrowRight -> switches to Bug Report and keeps focus on Bug tab
    await act(async () => {
      await Promise.resolve();
      featureTab.focus();
      featureTab.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    });

    expect(bugTab.getAttribute('aria-selected')).toBe('true');
    expect(featureTab.getAttribute('aria-selected')).toBe('false');
    expect(panel.getAttribute('aria-labelledby')).toBe(bugTab.id);
    expect(document.activeElement).toBe(bugTab);
    expect(container?.textContent).toContain('Submit Bug Report');

    // Press ArrowLeft -> switches back to Feature Request and keeps focus on Feature tab
    await act(async () => {
      await Promise.resolve();
      bugTab.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    });

    expect(featureTab.getAttribute('aria-selected')).toBe('true');
    expect(panel.getAttribute('aria-labelledby')).toBe(featureTab.id);
    expect(document.activeElement).toBe(featureTab);
    expect(container?.textContent).toContain('Submit Feature Request');
  });

  it('traps Tab/Shift+Tab focus, preserves roving-tabindex tablist, and restores focus on close', async () => {
    const trigger = document.createElement('button');
    trigger.textContent = 'Open Feedback';
    document.body.appendChild(trigger);
    trigger.focus();
    expect(document.activeElement).toBe(trigger);

    const parentEscapeSpy = vi.fn();
    const onDocKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') parentEscapeSpy(e);
    };
    document.addEventListener('keydown', onDocKeyDown);

    try {
      await act(async () => {
        await Promise.resolve();
        root?.render(<FeedbackDialog initialType="feature" onClose={vi.fn()} />);
      });

      const closeBtn =
        container?.querySelector<HTMLButtonElement>('button[aria-label="Close feedback dialog"]') ?? null;
      const submitBtn = container?.querySelector<HTMLButtonElement>('button[type="submit"]') ?? null;
      const featureTab = container?.querySelector<HTMLButtonElement>('[role="tab"][aria-selected="true"]') ?? null;
      const bugTab = container?.querySelector<HTMLButtonElement>('[role="tab"][aria-selected="false"]') ?? null;
      expect(closeBtn).not.toBeNull();
      expect(submitBtn).not.toBeNull();
      expect(featureTab?.getAttribute('tabindex')).toBe('0');
      expect(bugTab?.getAttribute('tabindex')).toBe('-1');

      // Tab from last focusable element wraps to first focusable element
      submitBtn?.focus();
      expect(document.activeElement).toBe(submitBtn);
      await act(async () => {
        await Promise.resolve();
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
      });
      expect(document.activeElement).toBe(closeBtn);

      // Shift+Tab from first focusable element wraps to last focusable element
      await act(async () => {
        await Promise.resolve();
        document.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }),
        );
      });
      expect(document.activeElement).toBe(submitBtn);

      // Roving-tabindex tablist still works inside the focus trap
      await act(async () => {
        await Promise.resolve();
        featureTab?.focus();
        featureTab?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
      });
      expect(document.activeElement).toBe(bugTab);
      expect(bugTab?.getAttribute('tabindex')).toBe('0');
      expect(featureTab?.getAttribute('tabindex')).toBe('-1');

      // Escape stops propagation in capture phase before document bubble listeners
      await act(async () => {
        await Promise.resolve();
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      });
      expect(parentEscapeSpy).not.toHaveBeenCalled();

      // Unmounting restores focus to the trigger button
      await act(async () => {
        await Promise.resolve();
        root?.unmount();
      });
      root = null;
      expect(document.activeElement).toBe(trigger);
    } finally {
      document.removeEventListener('keydown', onDocKeyDown);
      trigger.remove();
    }
  });
});

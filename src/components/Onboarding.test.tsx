// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Onboarding from './Onboarding';

describe('Onboarding dialog accessibility', () => {
  let container: HTMLDivElement | null = null;
  let root: Root | null = null;

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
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

  it('sets role="dialog" and aria-modal="true", manages focus, and stops Escape propagation', async () => {
    const trigger = document.createElement('button');
    trigger.textContent = 'Launch';
    document.body.appendChild(trigger);
    trigger.focus();

    const onComplete = vi.fn();
    const docEscapeSpy = vi.fn();
    document.addEventListener('keydown', docEscapeSpy);

    try {
      await act(async () => {
        await Promise.resolve();
        root?.render(<Onboarding onComplete={onComplete} />);
      });

      const dialog = container?.querySelector<HTMLElement>('[role="dialog"]') ?? null;
      expect(dialog).not.toBeNull();
      expect(dialog?.getAttribute('aria-modal')).toBe('true');
      expect(dialog?.getAttribute('aria-labelledby')).toBe('onboarding-dialog-title');
      expect(document.activeElement).toBe(dialog);

      await act(async () => {
        await Promise.resolve();
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      });

      expect(onComplete).toHaveBeenCalledTimes(1);
      expect(docEscapeSpy).not.toHaveBeenCalled();

      await act(async () => {
        await Promise.resolve();
        root?.unmount();
      });
      root = null;
      expect(document.activeElement).toBe(trigger);
    } finally {
      document.removeEventListener('keydown', docEscapeSpy);
      trigger.remove();
    }
  });

  it('walks through all 5 updated tour steps reflecting breadcrumb, header filters, schedule states, and zoom/export', async () => {
    const onComplete = vi.fn();

    await act(async () => {
      await Promise.resolve();
      root?.render(<Onboarding onComplete={onComplete} />);
    });

    const getTitle = () => container?.querySelector('#onboarding-dialog-title')?.textContent;
    const getText = () => container?.textContent ?? '';
    const clickButton = async (label: string) => {
      const btn = Array.from(container?.querySelectorAll('button') ?? []).find((b) => b.textContent.trim() === label);
      expect(btn).toBeTruthy();
      await act(async () => {
        await Promise.resolve();
        btn?.click();
      });
    };

    expect(getTitle()).toBe('Welcome to GanttSmart!');
    expect(container?.querySelector('#onboarding-dialog-title svg.lucide-sparkles')).not.toBeNull();

    await clickButton('Next');
    expect(getTitle()).toBe('Switch Projects');
    expect(container?.querySelector('#onboarding-dialog-title svg.lucide-sparkles')).toBeNull();
    expect(container?.querySelector('svg.lucide-lightbulb')).not.toBeNull();
    expect(getText()).toContain('folder breadcrumb');
    expect(getText()).toContain('Initiatives, Sub-initiatives, Projects, or the Workspace root');
    expect(getText()).not.toContain('project dropdown in the filter bar');

    await clickButton('Next');
    expect(getTitle()).toBe('Filter & Search');
    expect(getText()).toContain('column-header search');
    expect(getText()).toContain('Assignee, Status, or Start/Due date range');
    expect(getText()).toContain('column picker');
    expect(getText()).not.toContain('priority chips');

    await clickButton('Next');
    expect(getTitle()).toBe('Interact with Tasks');
    expect(getText()).toContain('Done, In Progress, Late to Start, Overdue, Not Started');
    expect(getText()).toContain('Enter / i');
    expect(getText()).toContain('s for status');
    expect(getText()).toContain('F2 to rename');
    expect(getText()).toContain('connector dots');
    expect(getText()).toContain('Blocked by / Blocks');
    expect(getText()).toContain('Days Off');

    await clickButton('Next');
    expect(getTitle()).toBe('Zoom, Pan & Export');
    expect(getText()).toContain('Ctrl/Cmd + scroll');
    expect(getText()).toContain('Light, Dark, or System');
    expect(getText()).toContain('PNG or PDF');
    expect(getText()).toContain('R to sync');

    await clickButton('Get Started');
    expect(onComplete).toHaveBeenCalledTimes(1);
  });

  it('does not dismiss on backdrop click (dismissOnBackdrop={false}) and traps Tab/Shift+Tab focus', async () => {
    const onComplete = vi.fn();
    await act(async () => {
      await Promise.resolve();
      root?.render(<Onboarding onComplete={onComplete} />);
    });

    const backdrop = container?.querySelector<HTMLElement>('[data-dialog-backdrop="onboarding"]') ?? null;
    expect(backdrop).not.toBeNull();

    // Backdrop click must NOT dismiss Onboarding
    await act(async () => {
      await Promise.resolve();
      backdrop?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      backdrop?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(onComplete).not.toHaveBeenCalled();

    const buttons = Array.from(container?.querySelectorAll<HTMLButtonElement>('button') ?? []);
    const skipBtn = buttons[0];
    const nextBtn = buttons[buttons.length - 1];
    expect(skipBtn?.textContent.trim()).toBe('Skip Tour');
    expect(nextBtn?.textContent.trim()).toBe('Next');

    // Initial focus is on dialog container -> Shift+Tab wraps to last button (Next)
    await act(async () => {
      await Promise.resolve();
      document.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }),
      );
    });
    expect(document.activeElement).toBe(nextBtn);

    // Tab from last button wraps to first button (Skip Tour)
    await act(async () => {
      await Promise.resolve();
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
    });
    expect(document.activeElement).toBe(skipBtn);

    // Shift+Tab from first button wraps back to last button (Next)
    await act(async () => {
      await Promise.resolve();
      document.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }),
      );
    });
    expect(document.activeElement).toBe(nextBtn);
  });
});

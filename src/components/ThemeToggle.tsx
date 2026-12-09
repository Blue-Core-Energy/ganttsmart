import React from 'react';
import { Monitor, Moon, Sun } from 'lucide-react';
import type { ThemePreference } from '@/hooks/useTheme';

interface Props {
  theme: ThemePreference;
  onThemeChange: (theme: ThemePreference) => void;
}

const options: { value: ThemePreference; label: string; icon: () => React.JSX.Element }[] = [
  { value: 'dark', label: 'Dark', icon: () => <Moon size={13} strokeWidth={1.5} aria-hidden="true" /> },
  { value: 'light', label: 'Light', icon: () => <Sun size={13} strokeWidth={1.5} aria-hidden="true" /> },
  { value: 'system', label: 'System', icon: () => <Monitor size={13} strokeWidth={1.5} aria-hidden="true" /> },
];

export default function ThemeToggle({ theme, onThemeChange }: Props) {
  return (
    <div
      role="group"
      aria-label="Theme"
      className="flex items-center bg-bg-hover border border-border-secondary rounded-lg p-0.5 gap-0.5"
    >
      {options.map((opt) => {
        const Icon = opt.icon;
        const active = theme === opt.value;
        return (
          <button
            key={opt.value}
            type="button"
            aria-pressed={active}
            onClick={() => {
              onThemeChange(opt.value);
            }}
            className={`flex-1 flex items-center justify-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
              active
                ? 'bg-bg-card text-text-primary shadow-sm border border-border-secondary'
                : 'text-text-muted hover:text-text-secondary border border-transparent'
            }`}
            title={opt.label}
          >
            <Icon />
            <span>{opt.label}</span>
          </button>
        );
      })}
    </div>
  );
}

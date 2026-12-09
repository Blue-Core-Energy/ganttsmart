// Curated palette of saturated 600/700 hues with >= 4.5:1 contrast for white initials
const AVATAR_COLORS = [
  '#4f46e5', // indigo
  '#7c3aed', // violet
  '#db2777', // pink
  '#e11d48', // rose
  '#c2410c', // orange
  '#a16207', // amber
  '#15803d', // green
  '#0f766e', // teal
  '#0e7490', // cyan
  '#2563eb', // blue
  '#9333ea', // purple
  '#be123c', // crimson
];

function hashString(str: string): number {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = (hash << 5) - hash + str.charCodeAt(i);
    hash |= 0;
  }
  return Math.abs(hash);
}

function getAvatarProps(name: string): { initials: string; bgColor: string } {
  const trimmed = name.trim();
  if (!trimmed || trimmed === 'Unassigned') {
    return { initials: '?', bgColor: '#57606a' };
  }

  const parts = trimmed.split(/\s+/);
  let initials: string;
  if (parts.length >= 2) {
    const first = parts[0]?.[0] ?? '';
    const last = parts[parts.length - 1]?.[0] ?? '';
    initials = (first + last).toUpperCase();
  } else {
    initials = trimmed.slice(0, 2).toUpperCase();
  }

  const bgColor = AVATAR_COLORS[hashString(trimmed) % AVATAR_COLORS.length] ?? '#6366f1';

  return { initials, bgColor };
}

const SIZES = {
  sm: { container: 20, font: 9 },
  md: { container: 24, font: 10 },
  lg: { container: 32, font: 12 },
} as const;

interface AvatarProps {
  name: string;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
  as?: 'div' | 'span';
  omitTitle?: boolean;
}

export function Avatar({ name, size = 'md', className = '', as: Tag = 'div', omitTitle = false }: AvatarProps) {
  const { initials, bgColor } = getAvatarProps(name);
  const s = SIZES[size];

  return (
    <Tag
      data-avatar=""
      className={`inline-flex items-center justify-center rounded-full shrink-0 font-semibold text-white select-none ${className}`}
      style={{
        width: s.container,
        height: s.container,
        fontSize: s.font,
        backgroundColor: bgColor,
        lineHeight: 1,
      }}
      title={omitTitle ? undefined : name.trim() || undefined}
    >
      {initials}
    </Tag>
  );
}

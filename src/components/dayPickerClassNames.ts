// Plain module with zero react-day-picker imports so LazyDayPicker's bundle split stays intact.
const NAV_ROW_HEIGHT = 'h-7';

export const DAY_PICKER_CLASSNAMES = {
  root: 'text-text-primary text-xs',
  months: 'relative flex gap-4',
  month_caption: `flex items-center justify-center ${NAV_ROW_HEIGHT} mb-2 text-sm font-semibold text-text-primary`,
  nav: `absolute inset-x-0 top-0 z-10 flex items-center justify-between ${NAV_ROW_HEIGHT}`,
  button_previous:
    'w-7 h-7 inline-flex items-center justify-center rounded hover:bg-bg-hover text-text-muted hover:text-text-primary transition-colors cursor-pointer',
  button_next:
    'w-7 h-7 inline-flex items-center justify-center rounded hover:bg-bg-hover text-text-muted hover:text-text-primary transition-colors cursor-pointer',
  weekdays: 'flex',
  weekday: 'w-9 text-center text-[10px] font-medium text-text-muted py-1',
  week: 'flex',
  day: 'w-9 h-8 text-center text-xs',
  day_button:
    'w-full h-full rounded-[4px] hover:bg-accent/10 hover:text-accent transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-30 disabled:cursor-not-allowed disabled:hover:bg-transparent disabled:hover:text-inherit',
  selected: 'bg-accent text-white rounded-[4px] font-medium',
  today: 'font-bold text-accent',
  outside: 'text-text-muted/40',
  disabled: 'text-text-muted/30',
};

export const DAY_PICKER_RANGE_CLASSNAMES = {
  ...DAY_PICKER_CLASSNAMES,
  range_start: 'bg-accent text-white rounded-l-[4px] font-medium',
  range_end: 'bg-accent text-white rounded-r-[4px] font-medium',
  range_middle: 'bg-accent/15 text-accent',
};

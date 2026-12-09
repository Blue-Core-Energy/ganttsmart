import type { DayOff } from '@/types';
import { formatDayOffRange, type NonWorkSpan } from '@/utils/daysOff';

interface NonWorkSpanOverlaysProps {
  spans: readonly NonWorkSpan[];
  daysOff?: readonly DayOff[] | undefined;
  dayWidth: number;
  assigneeName?: string | undefined;
  pointerEventsNone?: boolean;
}

export default function NonWorkSpanOverlays({
  spans,
  daysOff,
  dayWidth,
  assigneeName,
  pointerEventsNone = false,
}: NonWorkSpanOverlaysProps) {
  return (
    <>
      {spans.map((span) => {
        const entry = daysOff?.find((e) => e.id === span.id);
        const rangeSuffix = entry ? ` · ${formatDayOffRange(entry)}` : '';
        const title =
          span.scope === 'person' && assigneeName
            ? `${span.label} · ${assigneeName} out${rangeSuffix}`
            : `${span.label}${rangeSuffix}`;

        return (
          <div
            key={span.id}
            data-day-off={span.label}
            data-day-off-scope={span.scope}
            className={`absolute top-0 bottom-0${pointerEventsNone ? ' pointer-events-none' : ''} ${span.scope === 'person' ? 'nonwork-person' : 'nonwork-company'}`}
            style={{ left: span.offset * dayWidth, width: span.days * dayWidth }}
            title={title}
          />
        );
      })}
    </>
  );
}

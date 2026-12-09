import type { DayOff } from '@/types';
import { formatDayOffRange, type NonWorkSpan } from '@/utils/daysOff';
import type { TimelineGeometry } from '@/utils/timelineGeometry';

interface NonWorkSpanOverlaysProps {
  spans: readonly NonWorkSpan[];
  daysOff?: readonly DayOff[] | undefined;
  geometry: TimelineGeometry;
  assigneeName?: string | undefined;
  pointerEventsNone?: boolean;
}

export default function NonWorkSpanOverlays({
  spans,
  daysOff,
  geometry,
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
        const { left, width } = geometry.spanRect(span);

        return (
          <div
            key={span.id}
            data-day-off={span.label}
            data-day-off-scope={span.scope}
            className={`absolute top-0 bottom-0${pointerEventsNone ? ' pointer-events-none' : ''} ${span.scope === 'person' ? 'nonwork-person' : 'nonwork-company'}`}
            style={{ left, width }}
            title={title}
          />
        );
      })}
    </>
  );
}

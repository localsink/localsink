import {
  index,
  int,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';

export const logsTable = sqliteTable(
  'logs',
  {
    id: int().primaryKey({ autoIncrement: true }),
    service_name: text().notNull(),
    timestamp: int().notNull(),
    level: text().notNull(),
    message: text().notNull(),
    trace_id: text(),
    span_id: text(),
    logger: text(),
    error: text({ mode: 'json' }).$type<{
      message?: string | undefined;
      stack?: string | undefined;
      type?: string | undefined;
      [key: string]: unknown;
    }>(),
    attributes: text({ mode: 'json' }).$type<Record<string, unknown>>(),
  },
  (t) => [
    index('idx_logs_timestamp').on(t.timestamp, t.id),
    index('idx_logs_service_name').on(t.service_name, t.timestamp, t.id),
    index('idx_logs_level').on(t.level, t.timestamp, t.id),
    index('idx_logs_trace_id').on(t.trace_id),
    index('idx_logs_span_id').on(t.span_id),
    index('idx_logs_logger').on(t.logger),
    index('idx_logs_service_name_id').on(t.service_name, t.id),
    index('idx_logs_level_id').on(t.level, t.id),
    index('idx_logs_logger_id').on(t.logger, t.id),
  ],
);

// Times are in microseconds, because epoch nanoseconds don't fit in a number.
export const spansTable = sqliteTable(
  'spans',
  {
    id: int().primaryKey({ autoIncrement: true }),
    trace_id: text().notNull(),
    span_id: text().notNull(),
    parent_span_id: text(),
    service_name: text().notNull(),
    name: text().notNull(),
    kind: text().notNull(),
    start_us: int().notNull(),
    duration_ns: int().notNull(),
    status: text({ enum: ['unset', 'ok', 'error'] }).notNull(),
    status_message: text(),
    scope: text(),
    attributes: text({ mode: 'json' }).$type<Record<string, unknown>>(),
    resource: text({ mode: 'json' }).$type<Record<string, unknown>>(),
    events: text({ mode: 'json' }).$type<
      { name: string; time_us: number; attributes: Record<string, unknown> }[]
    >(),
    links: text({ mode: 'json' }).$type<
      {
        trace_id: string;
        span_id: string;
        attributes: Record<string, unknown>;
      }[]
    >(),
  },
  (t) => [uniqueIndex('idx_spans_trace_id_span_id').on(t.trace_id, t.span_id)],
);

// One row per trace, derived from its spans each time some arrive.
export const tracesTable = sqliteTable('traces', {
  trace_id: text().primaryKey(),
  start_us: int().notNull(),
  end_us: int().notNull(),
  span_count: int().notNull(),
  error_count: int().notNull(),
  // The spans.id of the root span. Null until it arrives, which is usually last.
  root_id: int(),
});

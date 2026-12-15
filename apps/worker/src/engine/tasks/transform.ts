import type { TransformPayload } from '@taskflow/validation';

type Row = TransformPayload['records'][number];
type Operation = TransformPayload['operations'][number];
type Value = Row[string] | undefined;

/** Orders numbers by value and everything else as text. Missing values go last. */
function compare(a: Value, b: Value): number {
  if (a === b) return 0;
  if (a === undefined || a === null) return 1;
  if (b === undefined || b === null) return -1;
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0;
}

function matches(actual: Value, { operator, value }: Extract<Operation, { op: 'filter' }>): boolean {
  if (operator === 'eq') return actual === value;
  if (operator === 'ne') return actual !== value;
  if (actual === undefined || actual === null || value === null) return false;
  if (operator === 'contains') return String(actual).includes(String(value));
  const order = compare(actual, value);
  return { gt: order > 0, gte: order >= 0, lt: order < 0, lte: order <= 0 }[operator];
}

// Rows are rebuilt with Object.fromEntries, which treats a field named
// "__proto__" as ordinary data.
function apply(rows: Row[], operation: Operation): Row[] {
  switch (operation.op) {
    case 'pick': {
      const fields = new Set(operation.fields);
      return rows.map((row) => Object.fromEntries(Object.entries(row).filter(([key]) => fields.has(key))));
    }
    case 'rename':
      return rows.map((row) =>
        Object.fromEntries(
          Object.entries(row)
            .filter(([key]) => key !== operation.to || !Object.hasOwn(row, operation.from))
            .map(([key, value]) => [key === operation.from ? operation.to : key, value]),
        ),
      );
    case 'filter':
      return rows.filter((row) => matches(Object.hasOwn(row, operation.field) ? row[operation.field] : undefined, operation));
    case 'sort': {
      const direction = operation.direction === 'desc' ? -1 : 1;
      return rows.toSorted((a, b) => direction * compare(a[operation.field], b[operation.field]));
    }
  }
}

export function transformRecords({ records, operations }: Pick<TransformPayload, 'records' | 'operations'>): Row[] {
  return operations.reduce(apply, records);
}

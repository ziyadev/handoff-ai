import schema from "../convex/schema";

// A small in-memory stand-in for Convex's `ctx.db` (get/insert/patch/delete
// and indexed queries with eq/gt/gte/lt/lte ranges, ordered like Convex:
// by the index fields, then `_creationTime`). Enough to run mutation and
// query handlers in bun:test without a backend.

type Doc = Record<string, unknown> & { _creationTime: number; _id: string };
type Op = "eq" | "gt" | "gte" | "lt" | "lte";
interface Condition {
  field: string;
  op: Op;
  value: unknown;
}

const typeRank = (value: unknown): number => {
  if (value === undefined) {
    return 0;
  }
  if (value === null) {
    return 1;
  }
  if (typeof value === "number") {
    return 2;
  }
  if (typeof value === "boolean") {
    return 3;
  }
  return 4;
};

export const compareValues = (a: unknown, b: unknown): number => {
  const rank = typeRank(a) - typeRank(b);
  if (rank !== 0) {
    return rank;
  }
  if (typeof a === "number" && typeof b === "number") {
    return a - b;
  }
  if (typeof a === "boolean" && typeof b === "boolean") {
    return Number(a) - Number(b);
  }
  if (typeof a === "string" && typeof b === "string") {
    if (a === b) {
      return 0;
    }
    return a < b ? -1 : 1;
  }
  return 0;
};

const matches = (doc: Doc, { field, op, value }: Condition): boolean => {
  const cmp = compareValues(doc[field], value);
  switch (op) {
    case "eq":
      return cmp === 0;
    case "gt":
      return cmp > 0;
    case "gte":
      return cmp >= 0;
    case "lt":
      return cmp < 0;
    default:
      return cmp <= 0;
  }
};

const indexFields = (table: string, index: string): string[] => {
  const definition = (
    schema.tables as unknown as Record<
      string,
      { " indexes": () => { fields: string[]; indexDescriptor: string }[] }
    >
  )[table];
  const found = definition?.[" indexes"]().find(
    (item) => item.indexDescriptor === index
  );
  if (!found) {
    throw new Error(`Unknown index ${table}.${index}`);
  }
  return found.fields;
};

export class FakeDb {
  readonly tables = new Map<string, Map<string, Doc>>();
  private counter = 0;

  private table(name: string) {
    let rows = this.tables.get(name);
    if (!rows) {
      rows = new Map();
      this.tables.set(name, rows);
    }
    return rows;
  }

  rows(name: string): Doc[] {
    return [...this.table(name).values()];
  }

  get(table: string, id: string) {
    return Promise.resolve(this.table(table).get(id) ?? null);
  }

  insert(table: string, value: Record<string, unknown>) {
    this.counter += 1;
    const id = `${table}:${this.counter}`;
    const doc: Doc = { _id: id, _creationTime: this.counter };
    for (const [key, field] of Object.entries(value)) {
      if (field !== undefined) {
        doc[key] = structuredClone(field);
      }
    }
    this.table(table).set(id, doc);
    return Promise.resolve(id);
  }

  patch(table: string, id: string, fields: Record<string, unknown>) {
    const doc = this.table(table).get(id);
    if (!doc) {
      throw new Error(`patch: ${table} ${id} not found`);
    }
    for (const [key, value] of Object.entries(fields)) {
      if (value === undefined) {
        delete doc[key];
      } else {
        doc[key] = structuredClone(value);
      }
    }
    return Promise.resolve();
  }

  delete(table: string, id: string) {
    if (!this.table(table).delete(id)) {
      throw new Error(`delete: ${table} ${id} not found`);
    }
    return Promise.resolve();
  }

  query(table: string) {
    const scan = (index: string, conditions: Condition[]) => {
      const fields = indexFields(table, index);
      return this.rows(table)
        .filter((doc) => conditions.every((item) => matches(doc, item)))
        .sort((a, b) => {
          for (const field of fields) {
            const cmp = compareValues(a[field], b[field]);
            if (cmp !== 0) {
              return cmp;
            }
          }
          return a._creationTime - b._creationTime;
        })
        .map((doc) => structuredClone(doc));
    };
    return {
      withIndex: (
        index: string,
        build: (
          q: Record<Op, (f: string, v: unknown) => unknown>
        ) => unknown = (q) => q
      ) => {
        const conditions: Condition[] = [];
        const builder: Record<Op, (f: string, v: unknown) => unknown> = {
          eq: (field, value) => {
            conditions.push({ field, op: "eq", value });
            return builder;
          },
          gt: (field, value) => {
            conditions.push({ field, op: "gt", value });
            return builder;
          },
          gte: (field, value) => {
            conditions.push({ field, op: "gte", value });
            return builder;
          },
          lt: (field, value) => {
            conditions.push({ field, op: "lt", value });
            return builder;
          },
          lte: (field, value) => {
            conditions.push({ field, op: "lte", value });
            return builder;
          },
        };
        build(builder);
        const results = () => scan(index, conditions);
        return {
          take: (n: number) => Promise.resolve(results().slice(0, n)),
          first: () => Promise.resolve(results()[0] ?? null),
          collect: () => Promise.resolve(results()),
          [Symbol.asyncIterator]: () => {
            const docs = results();
            let next = 0;
            return {
              next: () => {
                const value = docs[next];
                next += 1;
                return Promise.resolve(
                  value === undefined
                    ? { done: true as const, value: undefined }
                    : { done: false as const, value }
                );
              },
            };
          },
        };
      },
    };
  }
}

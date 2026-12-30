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

/** A field's value, a dotted path read into nested objects ("state.running"). */
const fieldOf = (doc: Doc, field: string): unknown => {
  let value: unknown = doc;
  for (const part of field.split(".")) {
    value =
      typeof value === "object" && value !== null
        ? (value as Record<string, unknown>)[part]
        : undefined;
  }
  return value;
};

const matches = (doc: Doc, { field, op, value }: Condition): boolean => {
  const cmp = compareValues(fieldOf(doc, field), value);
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

const SEARCH_WORD = /[\p{L}\p{N}_]+/gu;

const searchWords = (text: unknown): string[] =>
  typeof text === "string" ? (text.toLowerCase().match(SEARCH_WORD) ?? []) : [];

/** How many query words prefix a word of `text` (Convex-style prefix search). */
const searchMatches = (text: unknown, query: string): number => {
  const words = searchWords(text);
  return searchWords(query).filter((term) =>
    words.some((word) => word.startsWith(term))
  ).length;
};

interface SearchBuilder {
  eq: (field: string, value: unknown) => SearchBuilder;
  search: (field: string, text: string) => SearchBuilder;
}

type FilterExpr = (doc: Doc) => unknown;
interface FilterBuilder {
  and: (...items: unknown[]) => FilterExpr;
  eq: (a: unknown, b: unknown) => FilterExpr;
  field: (name: string) => FilterExpr;
  neq: (a: unknown, b: unknown) => FilterExpr;
  or: (...items: unknown[]) => FilterExpr;
}

const evaluate = (item: unknown, doc: Doc): unknown =>
  typeof item === "function" ? (item as FilterExpr)(doc) : item;

const filterBuilder: FilterBuilder = {
  field: (name) => (doc) => doc[name],
  eq: (a, b) => (doc) =>
    compareValues(evaluate(a, doc), evaluate(b, doc)) === 0,
  neq: (a, b) => (doc) =>
    compareValues(evaluate(a, doc), evaluate(b, doc)) !== 0,
  and:
    (...items) =>
    (doc) =>
      items.every((item) => Boolean(evaluate(item, doc))),
  or:
    (...items) =>
    (doc) =>
      items.some((item) => Boolean(evaluate(item, doc))),
};

/** The chainable query result (order/filter/take/first/unique/paginate/iterate). */
const queryResult = (results: () => Doc[]) => {
  const self = {
    order: (direction: "asc" | "desc") =>
      queryResult(() =>
        direction === "desc" ? results().reverse() : results()
      ),
    filter: (build: (q: FilterBuilder) => unknown) => {
      const predicate = build(filterBuilder);
      return queryResult(() =>
        results().filter((doc) => Boolean(evaluate(predicate, doc)))
      );
    },
    take: (n: number) => Promise.resolve(results().slice(0, n)),
    first: () => Promise.resolve(results()[0] ?? null),
    unique: () => {
      const docs = results();
      if (docs.length > 1) {
        throw new Error("unique: more than one document");
      }
      return Promise.resolve(docs[0] ?? null);
    },
    collect: () => Promise.resolve(results()),
    // Cursor = number of rows already returned.
    paginate: ({
      cursor,
      numItems,
    }: {
      cursor: string | null;
      numItems: number;
    }) => {
      const docs = results();
      const start = cursor ? Number(cursor) : 0;
      const end = start + numItems;
      return Promise.resolve({
        page: docs.slice(start, end),
        isDone: end >= docs.length,
        continueCursor: String(Math.min(end, docs.length)),
      });
    },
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
  return self;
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

  /** Like Convex: the id when it has `table`'s shape, else null (no existence check). */
  normalizeId(table: string, id: string) {
    return id.startsWith(`${table}:`) && this.tables.has(table) ? id : null;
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
      // A plain table scan, by creation time (`ctx.db.query(table).take(n)`).
      ...queryResult(() =>
        this.rows(table)
          .toSorted((a, b) => a._creationTime - b._creationTime)
          .map((doc) => structuredClone(doc))
      ),
      /**
       * Full-text search: rows matching every `eq` filter where a query word
       * prefixes a word of the search field, most matched words first.
       */
      withSearchIndex: (
        _index: string,
        build: (q: SearchBuilder) => unknown
      ) => {
        const filters: Condition[] = [];
        const state: { search?: { field: string; text: string } } = {};
        const builder: SearchBuilder = {
          search: (field, text) => {
            state.search = { field, text };
            return builder;
          },
          eq: (field, value) => {
            filters.push({ field, op: "eq", value });
            return builder;
          },
        };
        build(builder);
        const run = (): Doc[] => {
          const query = state.search;
          if (!query) {
            throw new Error("withSearchIndex: missing search()");
          }
          return this.rows(table)
            .filter((doc) => filters.every((item) => matches(doc, item)))
            .map((doc) => ({
              doc,
              hits: searchMatches(doc[query.field], query.text),
            }))
            .filter((row) => row.hits > 0)
            .sort((a, b) => b.hits - a.hits)
            .map((row) => structuredClone(row.doc));
        };
        return queryResult(run);
      },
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
        return queryResult(() => scan(index, conditions));
      },
    };
  }
}

/**
 * A thread row as the backend reads it: the lead's turn state from its
 * `threadTurns` row when there is one (threadModel.leadTurnState).
 */
export const withLeadTurnRow = <Row extends Record<string, unknown>>(
  db: FakeDb,
  thread: Row
): Row => {
  const turn = db
    .rows("threadTurns")
    .find((row) => row.threadId === thread._id);
  return turn ? { ...thread, orchestrator: turn.state } : thread;
};

/** Sets the lead's turn state: the thread field and its row, if any. */
export const setLeadTurnRow = async (
  db: FakeDb,
  threadId: string,
  state: Record<string, unknown>,
  fields: Record<string, unknown> = {}
): Promise<void> => {
  await db.patch("threads", threadId, { ...fields, orchestrator: state });
  const turn = db.rows("threadTurns").find((row) => row.threadId === threadId);
  if (turn) {
    await db.patch("threadTurns", turn._id, { state });
  }
};

/** A `SqlStorageCursor` over rows `bun:sqlite` already read. */

export type Row = Record<string, SqlStorageValue>;

export const toBinding = (value: unknown): unknown => {
  if (value instanceof ArrayBuffer) {
    return new Uint8Array(value);
  }
  if (typeof value === "boolean") {
    return value ? 1 : 0;
  }
  return value === undefined ? null : value;
};

export const fromColumn = (value: unknown): SqlStorageValue => {
  if (value instanceof Uint8Array) {
    return value.buffer.slice(
      value.byteOffset,
      value.byteOffset + value.byteLength
    ) as ArrayBuffer;
  }
  if (typeof value === "bigint") {
    return Number(value);
  }
  return value as SqlStorageValue;
};

export class LocalCursor<T extends Row> {
  readonly columnNames: string[];
  readonly rowsRead: number;
  readonly rowsWritten: number;
  readonly #rows: T[];
  #index = 0;

  constructor(columnNames: string[], rows: T[], rowsWritten: number) {
    this.columnNames = columnNames;
    this.#rows = rows;
    this.rowsRead = rows.length;
    this.rowsWritten = rowsWritten;
  }

  next(): IteratorResult<T, undefined> {
    if (this.#index >= this.#rows.length) {
      return { done: true, value: undefined };
    }
    const value = this.#rows[this.#index] as T;
    this.#index += 1;
    return { done: false, value };
  }

  toArray(): T[] {
    const rest = this.#rows.slice(this.#index);
    this.#index = this.#rows.length;
    return rest;
  }

  one(): T {
    const rows = this.toArray();
    if (rows.length !== 1) {
      throw new Error(
        `Expected exactly one result from SQL query, but got ${rows.length}.`
      );
    }
    return rows[0] as T;
  }

  *raw<U extends SqlStorageValue[]>(): IterableIterator<U> {
    for (const row of this.toArray()) {
      yield this.columnNames.map((name) => row[name]) as U;
    }
  }

  [Symbol.iterator](): IterableIterator<T> {
    return this.toArray()[Symbol.iterator]();
  }
}

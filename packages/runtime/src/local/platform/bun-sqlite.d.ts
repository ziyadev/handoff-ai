/* biome-ignore-all lint/style/useConsistentMethodSignatures: mirrors bun:sqlite. */
/** The slice of `bun:sqlite` the local platform uses (no bun-types here). */
declare module "bun:sqlite" {
  export interface Statement {
    all(...params: unknown[]): Record<string, unknown>[];
    readonly columnNames: string[];
    finalize(): void;
    run(...params: unknown[]): { changes: number; lastInsertRowid: number };
  }
  export class Database {
    constructor(
      filename: string,
      options?: { create?: boolean; strict?: boolean }
    );
    prepare(sql: string): Statement;
    run(sql: string, ...params: unknown[]): { changes: number };
    transaction<A extends unknown[], R>(
      fn: (...args: A) => R
    ): (...args: A) => R;
    close(): void;
  }
}

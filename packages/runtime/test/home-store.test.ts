import { describe, expect, test } from "bun:test";
import { toBase64 } from "../src/crypto.ts";
import { HomeStore, homeKey } from "../src/home-store.ts";

const KEY = toBase64(crypto.getRandomValues(new Uint8Array(32)));
const OWNER = { organizationId: "org_1", userId: "user_1" };
const OTHER = { organizationId: "org_1", userId: "user_2" };

/** The slice of `R2Bucket` that `HomeStore` uses, in memory. */
const memoryBucket = () => {
  const objects = new Map<string, string>();
  const bucket = {
    head: (key: string) => Promise.resolve(objects.has(key) ? {} : null),
    get: (key: string) => {
      const body = objects.get(key);
      return Promise.resolve(
        body === undefined
          ? null
          : { json: () => Promise.resolve(JSON.parse(body)) }
      );
    },
    put: (key: string, body: string) => {
      objects.set(key, body);
      return Promise.resolve({});
    },
    delete: (key: string) => {
      objects.delete(key);
      return Promise.resolve();
    },
  };
  return { objects, bucket: bucket as unknown as R2Bucket };
};

const archive = () => new Uint8Array([31, 139, 8, 0, 1, 2, 3, 4, 5]);

describe("HomeStore", () => {
  test("round-trips an archive, encrypted at rest", async () => {
    const { objects, bucket } = memoryBucket();
    const store = new HomeStore(bucket, KEY);
    expect(await store.has(OWNER)).toBe(false);
    expect(await store.load(OWNER)).toBeUndefined();
    await store.save(OWNER, archive());
    expect(await store.has(OWNER)).toBe(true);
    expect(await store.load(OWNER)).toEqual(archive());
    const stored = objects.get(homeKey(OWNER)) ?? "";
    expect(stored).not.toContain(toBase64(archive()));
  });

  test("an archive can't be moved to another user", async () => {
    const { objects, bucket } = memoryBucket();
    const store = new HomeStore(bucket, KEY);
    await store.save(OWNER, archive());
    objects.set(homeKey(OTHER), objects.get(homeKey(OWNER)) ?? "");
    await expect(store.load(OTHER)).rejects.toThrow();
  });

  test("delete removes it", async () => {
    const { bucket } = memoryBucket();
    const store = new HomeStore(bucket, KEY);
    await store.save(OWNER, archive());
    await store.delete(OWNER);
    expect(await store.has(OWNER)).toBe(false);
  });

  test("keys are per org + user and escaped", () => {
    expect(homeKey({ organizationId: "a/b", userId: "c" })).toBe(
      "claude-home/v1/a%2Fb/c.json"
    );
  });
});

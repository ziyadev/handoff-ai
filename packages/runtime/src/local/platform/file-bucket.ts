/**
 * The slice of R2 the runtime uses, on the local disk: one file per key
 * under `root`. Multipart uploads stage parts next to the target and
 * concatenate them on `complete`.
 */
import { createReadStream, createWriteStream } from "node:fs";
import {
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { dirname, join, relative, sep } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

const PARTS_DIR = ".multipart";

const safeKey = (key: string): string => {
  const parts = key.split("/").filter((part) => part && part !== "..");
  if (parts.length === 0) {
    throw new Error(`Invalid object key: ${key}`);
  }
  return parts.join(sep);
};

const walk = async (dir: string): Promise<string[]> => {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  const files = await Promise.all(
    entries.map((entry) => {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        return entry.name === PARTS_DIR ? [] : walk(path);
      }
      return [path];
    })
  );
  return files.flat();
};

const objectOf = (key: string, size: number, uploaded: Date) => ({
  key,
  size,
  uploaded,
  etag: `${size}-${uploaded.getTime()}`,
  httpEtag: `"${size}-${uploaded.getTime()}"`,
  version: "1",
  checksums: {},
  storageClass: "Standard",
});

export class FileBucket {
  readonly #root: string;
  #uploads = 0;

  constructor(root: string) {
    this.#root = root;
  }

  #path(key: string): string {
    return join(this.#root, safeKey(key));
  }

  async head(key: string) {
    try {
      const info = await stat(this.#path(key));
      return objectOf(key, info.size, info.mtime);
    } catch {
      return null;
    }
  }

  async get(key: string) {
    const path = this.#path(key);
    const head = await this.head(key);
    if (!head) {
      return null;
    }
    return {
      ...head,
      get body() {
        return Readable.toWeb(
          createReadStream(path)
        ) as unknown as ReadableStream;
      },
      arrayBuffer: async () => {
        const data = await readFile(path);
        return data.buffer.slice(
          data.byteOffset,
          data.byteOffset + data.byteLength
        ) as ArrayBuffer;
      },
      text: async () => await readFile(path, "utf8"),
    };
  }

  async put(
    key: string,
    value: ReadableStream | ArrayBuffer | string | Uint8Array
  ) {
    const path = this.#path(key);
    await mkdir(dirname(path), { recursive: true });
    const temp = `${path}.${process.pid}.${Date.now()}.tmp`;
    if (value instanceof ReadableStream) {
      await pipeline(Readable.fromWeb(value as never), createWriteStream(temp));
    } else {
      await writeFile(
        temp,
        typeof value === "string" ? value : new Uint8Array(value as ArrayBuffer)
      );
    }
    await rename(temp, path);
    return await this.head(key);
  }

  async delete(keys: string | string[]): Promise<void> {
    const list = Array.isArray(keys) ? keys : [keys];
    await Promise.all(list.map((key) => rm(this.#path(key), { force: true })));
  }

  async list(
    options: { cursor?: string; limit?: number; prefix?: string } = {}
  ) {
    const prefix = options.prefix ?? "";
    const files = await walk(this.#root);
    const objects = await Promise.all(
      files
        .map((file) => relative(this.#root, file).split(sep).join("/"))
        .filter((key) => key.startsWith(prefix) && !key.endsWith(".tmp"))
        .sort()
        .map(async (key) => {
          const info = await stat(this.#path(key));
          return objectOf(key, info.size, info.mtime);
        })
    );
    return { objects, truncated: false as const, delimitedPrefixes: [] };
  }

  createMultipartUpload(key: string) {
    this.#uploads += 1;
    const uploadId = `${Date.now()}-${process.pid}-${this.#uploads}`;
    const partsDir = join(this.#root, PARTS_DIR, uploadId);
    const target = this.#path(key);
    const partPath = (partNumber: number) =>
      join(partsDir, String(partNumber).padStart(6, "0"));
    return Promise.resolve({
      key,
      uploadId,
      uploadPart: async (
        partNumber: number,
        value: ArrayBuffer | Uint8Array | string
      ) => {
        await mkdir(partsDir, { recursive: true });
        await writeFile(
          partPath(partNumber),
          typeof value === "string"
            ? value
            : new Uint8Array(value as ArrayBuffer)
        );
        return { partNumber, etag: `${uploadId}-${partNumber}` };
      },
      complete: async (parts: { partNumber: number }[]) => {
        await mkdir(dirname(target), { recursive: true });
        const temp = `${target}.${uploadId}.tmp`;
        const out = createWriteStream(temp);
        for (const part of [...parts].sort(
          (a, b) => a.partNumber - b.partNumber
        )) {
          // Parts are appended in order, one after another.
          // biome-ignore lint/performance/noAwaitInLoops: sequential by design.
          await pipeline(createReadStream(partPath(part.partNumber)), out, {
            end: false,
          });
        }
        await new Promise<void>((resolve, reject) => {
          out.end((error?: Error | null) =>
            error ? reject(error) : resolve()
          );
        });
        await rename(temp, target);
        await rm(partsDir, { recursive: true, force: true });
        return await this.head(key);
      },
      abort: async () => {
        await rm(partsDir, { recursive: true, force: true });
      },
    });
  }
}

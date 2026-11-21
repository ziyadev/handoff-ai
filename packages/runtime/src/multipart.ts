/** Streams bytes of unknown length into R2 through a multipart upload. */

/** R2 wants every part but the last the same size (>= 5 MiB). */
export const PART_SIZE = 16 * 1024 * 1024;

const toBytes = (chunk: unknown): Uint8Array => {
  if (chunk instanceof Uint8Array) {
    return chunk;
  }
  if (chunk instanceof ArrayBuffer) {
    return new Uint8Array(chunk);
  }
  if (ArrayBuffer.isView(chunk)) {
    return new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength);
  }
  throw new Error("Expected a byte stream.");
};

/**
 * Re-chunks a byte stream into parts of exactly `partSize` bytes (the last
 * one may be smaller; nothing is yielded for an empty stream). The consumer
 * pulls the next part only after handling the previous one (backpressure).
 */
export async function* chunkStream(
  stream: AsyncIterable<unknown>,
  partSize: number = PART_SIZE
): AsyncGenerator<Uint8Array> {
  let part = new Uint8Array(partSize);
  let filled = 0;
  for await (const raw of stream) {
    const bytes = toBytes(raw);
    let offset = 0;
    while (offset < bytes.byteLength) {
      const take = Math.min(partSize - filled, bytes.byteLength - offset);
      part.set(bytes.subarray(offset, offset + take), filled);
      filled += take;
      offset += take;
      if (filled === partSize) {
        yield part;
        part = new Uint8Array(partSize);
        filled = 0;
      }
    }
  }
  if (filled > 0) {
    yield part.subarray(0, filled);
  }
}

export interface StagedUpload {
  abort: () => Promise<void>;
  complete: () => Promise<void>;
  sizeBytes: number;
}

type MultipartBucket = Pick<R2Bucket, "createMultipartUpload">;

/**
 * Uploads every part of `stream` to `key` but doesn't complete: the caller
 * checks the producer's exit code first, then completes or aborts. Aborts
 * itself (and rethrows) when reading or uploading fails.
 */
export const stageMultipartUpload = async (
  bucket: MultipartBucket,
  key: string,
  stream: AsyncIterable<unknown>,
  partSize: number = PART_SIZE
): Promise<StagedUpload> => {
  const upload = await bucket.createMultipartUpload(key);
  const parts: R2UploadedPart[] = [];
  let sizeBytes = 0;
  const abort = async (): Promise<void> => {
    await upload.abort().catch(() => undefined);
  };
  try {
    for await (const part of chunkStream(stream, partSize)) {
      parts.push(await upload.uploadPart(parts.length + 1, part));
      sizeBytes += part.byteLength;
    }
    if (parts.length === 0) {
      throw new Error("The snapshot stream was empty.");
    }
  } catch (error) {
    await abort();
    throw error;
  }
  return {
    sizeBytes,
    abort,
    complete: async () => {
      await upload.complete(parts);
    },
  };
};

type ListDeleteBucket = Pick<R2Bucket, "list" | "delete">;

/** Every key under `prefix` (follows list pagination). */
export const listKeys = async (
  bucket: ListDeleteBucket,
  prefix: string,
  cursor?: string
): Promise<string[]> => {
  const page = await bucket.list({ prefix, ...(cursor ? { cursor } : {}) });
  const keys = page.objects.map((object) => object.key);
  if (!page.truncated) {
    return keys;
  }
  return [...keys, ...(await listKeys(bucket, prefix, page.cursor))];
};

const DELETE_BATCH = 1000;

/** Deletes every key under `prefix` except `keep`; returns how many. */
export const deletePrefix = async (
  bucket: ListDeleteBucket,
  prefix: string,
  keep?: string
): Promise<number> => {
  const keys = (await listKeys(bucket, prefix)).filter((key) => key !== keep);
  const batches: string[][] = [];
  for (let start = 0; start < keys.length; start += DELETE_BATCH) {
    batches.push(keys.slice(start, start + DELETE_BATCH));
  }
  await Promise.all(batches.map((batch) => bucket.delete(batch)));
  return keys.length;
};

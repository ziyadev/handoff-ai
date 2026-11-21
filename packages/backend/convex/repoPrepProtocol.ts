// The runtime Worker's repo-prep callback (POST /harness/callback with
// `kind: "repo-prep"`), see packages/runtime/src/repo-prep.ts. Hand-rolled
// validation like harnessProtocol.ts.

export const PREP_STATUSES = [
  "building",
  "ready",
  "failed",
  "cancelled",
] as const;
export const PREP_STEPS = [
  "starting",
  "cloning",
  "installing",
  "snapshotting",
] as const;

export type PrepStatus = (typeof PREP_STATUSES)[number];
export type PrepStep = (typeof PREP_STEPS)[number];

export interface RepoPrepEvent {
  commitSha?: string;
  durationMs?: number;
  error?: string;
  logTail?: string;
  organizationId: string;
  prepId: string;
  repositoryId: string;
  sizeBytes?: number;
  snapshotKey?: string;
  status: PrepStatus;
  step?: PrepStep;
  userId: string;
}

const MAX_ID = 128;
const MAX_KEY = 512;
const MAX_ERROR = 500;
const MAX_LOG = 8000;
const MAX_SIZE_BYTES = 64 * 1024 ** 3;
const MAX_DURATION_MS = 24 * 60 * 60_000;
const COMMIT_SHA = /^[0-9a-f]{40}$/u;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const text = (value: unknown, max: number) =>
  typeof value === "string" && value.length > 0 && value.length <= max
    ? value
    : undefined;

/** Clips instead of rejecting: a long log shouldn't drop the status update. */
const clipped = (value: unknown, max: number) =>
  typeof value === "string" && value.length > 0 ? value.slice(-max) : undefined;

const bounded = (value: unknown, max: number) =>
  typeof value === "number" &&
  Number.isFinite(value) &&
  value >= 0 &&
  value <= max
    ? value
    : undefined;

const oneOf = <T extends string>(values: readonly T[], value: unknown) =>
  values.find((candidate) => candidate === value);

export const isRepoPrepCallback = (value: unknown) =>
  isRecord(value) && value.kind === "repo-prep";

/** Validates a repo-prep callback body; null if malformed. */
export const parseRepoPrepEvent = (value: unknown): RepoPrepEvent | null => {
  if (!isRecord(value)) {
    return null;
  }
  const organizationId = text(value.organizationId, MAX_ID);
  const userId = text(value.userId, MAX_ID);
  const repositoryId = text(value.repositoryId, MAX_ID);
  const prepId = text(value.prepId, MAX_ID);
  const status = oneOf(PREP_STATUSES, value.status);
  if (!(organizationId && userId && repositoryId && prepId && status)) {
    return null;
  }
  const step = oneOf(PREP_STEPS, value.step);
  const commitSha =
    typeof value.commitSha === "string" && COMMIT_SHA.test(value.commitSha)
      ? value.commitSha
      : undefined;
  const event: RepoPrepEvent = {
    organizationId,
    userId,
    repositoryId,
    prepId,
    status,
    ...(step ? { step } : {}),
    ...(commitSha ? { commitSha } : {}),
  };
  const snapshotKey = text(value.snapshotKey, MAX_KEY);
  const sizeBytes = bounded(value.sizeBytes, MAX_SIZE_BYTES);
  const durationMs = bounded(value.durationMs, MAX_DURATION_MS);
  const error = clipped(value.error, MAX_ERROR);
  const logTail = clipped(value.logTail, MAX_LOG);
  return {
    ...event,
    ...(snapshotKey ? { snapshotKey } : {}),
    ...(sizeBytes === undefined ? {} : { sizeBytes }),
    ...(durationMs === undefined ? {} : { durationMs }),
    ...(error ? { error } : {}),
    ...(logTail ? { logTail } : {}),
  };
};

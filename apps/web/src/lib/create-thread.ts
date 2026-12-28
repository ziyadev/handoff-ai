import { api } from "@handoff/backend/convex/_generated/api";
import { useMutation } from "convex/react";
import type { FunctionArgs, FunctionReturnType } from "convex/server";
import { useCallback } from "react";

type CreateArgs = Omit<FunctionArgs<typeof api.threads.create>, "number">;
type Created = FunctionReturnType<typeof api.threads.create>;

/**
 * Starts a task with `api.threads.create`, its number reserved first
 * (`threadNumbers.reserve`): the reservation is a tiny transaction, so when
 * many tasks start at once only it retries on the workspace's number
 * counter, never the whole create. If reserving fails the create takes a
 * number itself.
 */
export const withReservedNumber = async (
  reserve: () => Promise<{ number: number }>,
  create: (args: FunctionArgs<typeof api.threads.create>) => Promise<Created>,
  args: CreateArgs
): Promise<Created> => {
  let number: number | undefined;
  try {
    ({ number } = await reserve());
  } catch {
    number = undefined;
  }
  return await create(number === undefined ? args : { ...args, number });
};

/** `api.threads.create` with the number reserved first (withReservedNumber). */
export const useCreateThread = (): ((args: CreateArgs) => Promise<Created>) => {
  const reserve = useMutation(api.threadNumbers.reserve);
  const create = useMutation(api.threads.create);
  return useCallback(
    (args: CreateArgs) => withReservedNumber(() => reserve({}), create, args),
    [create, reserve]
  );
};

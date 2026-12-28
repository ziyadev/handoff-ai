/**
 * The thread a message goes to: the loaded thread, else the id it was opened
 * by (a chat knows its id before `threads.get` answers). A key (`HND-12`)
 * names no id until the thread loads.
 */
export const sendTargetOf = <ThreadId extends string>(
  loaded: ThreadId | undefined,
  ref: string | { id: ThreadId } | undefined
): ThreadId | undefined => {
  if (loaded) {
    return loaded;
  }
  return typeof ref === "object" ? ref.id : undefined;
};

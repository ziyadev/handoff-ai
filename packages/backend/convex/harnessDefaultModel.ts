import { HARNESS_DEFAULT_MODEL, isHarnessModel } from "./harnessModels";

/**
 * The catalog model a worker run uses. Precedence:
 * 1. an explicit model from the role, orchestrator or delegation (anything
 *    but "Harness default"),
 * 2. the connection's default model (Harnesses > Default model),
 * 3. the built-in default: no `--model`, the harness picks.
 * A saved default the harness no longer lists is ignored.
 */
export const resolveRunModel = (
  harnessId: string,
  sessionModelId: string,
  connectionDefault: string | undefined
): string => {
  if (sessionModelId !== HARNESS_DEFAULT_MODEL) {
    return sessionModelId;
  }
  return connectionDefault && isHarnessModel(harnessId, connectionDefault)
    ? connectionDefault
    : HARNESS_DEFAULT_MODEL;
};

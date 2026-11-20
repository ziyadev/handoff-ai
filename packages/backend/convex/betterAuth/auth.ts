import { createAuth } from "../auth";

// Static instance used ONLY by the Better Auth CLI to generate the schema
// (`bunx auth@1.7 generate --output generatedSchema.ts`, run in this folder).
// Keep this file free of any other code.
// biome-ignore lint/suspicious/noExplicitAny: the CLI needs an instance; no Convex ctx exists here.
export const auth = createAuth({} as any);

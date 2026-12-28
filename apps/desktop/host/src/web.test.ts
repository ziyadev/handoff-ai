import { describe, expect, test } from "bun:test";
import { serve, sleep } from "bun";
import { WEB_IDLE_TIMEOUT_S, withIdleTimeout } from "./web.ts";

const SILENT_MS = 11_000;

describe("the web server's idle timeout", () => {
  test("is set when the server sets none, kept when it does", () => {
    expect(withIdleTimeout({ port: 1 })).toEqual({
      port: 1,
      idleTimeout: WEB_IDLE_TIMEOUT_S,
    });
    expect(withIdleTimeout({ idleTimeout: 30 }).idleTimeout).toBe(30);
  });

  test(
    "a page that takes longer than Bun's 10 s default still arrives",
    async () => {
      const server = serve(
        withIdleTimeout({
          hostname: "127.0.0.1",
          port: 0,
          fetch: async () => {
            await sleep(SILENT_MS);
            return new Response("page");
          },
        })
      );
      try {
        const response = await fetch(`http://127.0.0.1:${server.port}/`);
        expect(await response.text()).toBe("page");
      } finally {
        await server.stop(true);
      }
    },
    SILENT_MS + 5000
  );
});

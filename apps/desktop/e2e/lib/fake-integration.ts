/**
 * A fake remote MCP integration for e2e runs: the OAuth 2.1 endpoints an MCP
 * client discovers (protected resource and authorization server metadata,
 * dynamic client registration, an /authorize that approves at once, /token)
 * and a Streamable HTTP MCP endpoint at /mcp answering initialize,
 * tools/list and tools/call from the caller's handlers. Point Handoff at it
 * with HANDOFF_INTEGRATION_URLS={"<id>": "<url>/mcp"}.
 */

export interface FakeTool {
  name: string;
  readOnly: boolean;
}

export interface FakeIntegration {
  /** tools/call names, in order. */
  calls: string[];
  stop: () => void;
  /** e.g. http://127.0.0.1:14990 (the MCP endpoint is `${url}/mcp`). */
  url: string;
}

const TOKEN = "fake-access-token";
const CODE = "fake-code";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

const rpcResult = (id: unknown, result: unknown) =>
  json({ jsonrpc: "2.0", id, result });

interface RpcMessage {
  id?: unknown;
  method?: string;
  params?: { name?: string; arguments?: unknown; protocolVersion?: string };
}

export const serveFakeIntegration = (
  port: number,
  options: {
    answer: (tool: string, args: unknown) => unknown;
    name: string;
    tools: readonly FakeTool[];
  }
): FakeIntegration => {
  const calls: string[] = [];
  const origin = `http://127.0.0.1:${port}`;
  const mcp = async (request: Request): Promise<Response> => {
    if (request.method !== "POST") {
      return new Response(null, { status: 405 });
    }
    if (request.headers.get("authorization") !== `Bearer ${TOKEN}`) {
      return new Response("unauthorized", {
        status: 401,
        headers: {
          "www-authenticate": `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp"`,
        },
      });
    }
    const message = (await request.json()) as RpcMessage;
    if (message.id === undefined) {
      return new Response(null, { status: 202 });
    }
    if (message.method === "initialize") {
      return rpcResult(message.id, {
        protocolVersion: message.params?.protocolVersion ?? "2025-06-18",
        capabilities: { tools: {} },
        serverInfo: { name: options.name, version: "1.0.0" },
      });
    }
    if (message.method === "tools/list") {
      return rpcResult(message.id, {
        tools: options.tools.map((tool) => ({
          name: tool.name,
          description: `${tool.name} (fake)`,
          inputSchema: { type: "object", properties: {} },
          annotations: { readOnlyHint: tool.readOnly },
        })),
      });
    }
    if (message.method === "tools/call") {
      const name = message.params?.name ?? "";
      calls.push(name);
      const result = options.answer(name, message.params?.arguments ?? {});
      return rpcResult(message.id, {
        content: [{ type: "text", text: JSON.stringify(result) }],
      });
    }
    return json({
      jsonrpc: "2.0",
      id: message.id,
      error: { code: -32_601, message: "Method not found" },
    });
  };

  // biome-ignore lint/correctness/noUndeclaredVariables: runs under Bun.
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port,
    fetch: async (request) => {
      const url = new URL(request.url);
      const path = url.pathname;
      if (path.startsWith("/.well-known/oauth-protected-resource")) {
        return json({
          resource: `${origin}/mcp`,
          authorization_servers: [origin],
        });
      }
      if (
        path.startsWith("/.well-known/oauth-authorization-server") ||
        path.startsWith("/.well-known/openid-configuration")
      ) {
        return json({
          issuer: origin,
          authorization_endpoint: `${origin}/authorize`,
          token_endpoint: `${origin}/token`,
          registration_endpoint: `${origin}/register`,
          response_types_supported: ["code"],
          grant_types_supported: ["authorization_code", "refresh_token"],
          code_challenge_methods_supported: ["S256"],
          token_endpoint_auth_methods_supported: ["none"],
        });
      }
      if (path === "/register") {
        const body = (await request.json()) as Record<string, unknown>;
        return json(
          {
            ...body,
            client_id: "fake-client",
            token_endpoint_auth_method: "none",
          },
          201
        );
      }
      if (path === "/authorize") {
        // Approves at once, as if the person signed in and allowed access.
        const back = new URL(url.searchParams.get("redirect_uri") ?? "");
        back.searchParams.set("code", CODE);
        back.searchParams.set("state", url.searchParams.get("state") ?? "");
        return Response.redirect(back.toString(), 302);
      }
      if (path === "/token") {
        return json({
          access_token: TOKEN,
          token_type: "Bearer",
          expires_in: 3600,
          refresh_token: "fake-refresh-token",
        });
      }
      if (path === "/mcp") {
        return await mcp(request);
      }
      return new Response("not found", { status: 404 });
    },
  });
  return { calls, stop: () => server.stop(true), url: origin };
};

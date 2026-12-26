/**
 * A stand-in for the desktop host (agent-shutdown.test.ts): records agents
 * in `<dataDir>`, runs `claude` (a stub on `<binDir>`) in a sandbox, prints
 * what the stub prints, and on SIGTERM stops every agent before exiting,
 * as the host's shutdown does (runtime.stop -> AgentRegistry.stopAll).
 *
 *   bun agent-host.ts <dataDir> <sandbox> <binDir>
 */
import { AgentRegistry } from "../../src/local/platform/agent-registry.ts";
import { HostContainer } from "../../src/local/platform/host-container.ts";

const [dataDir = "", sandbox = "", binDir = ""] = process.argv.slice(2);
const agents = new AgentRegistry(dataDir);
const box = new HostContainer({
  agents,
  root: sandbox,
  pathBefore: [binDir],
  pathAfter: [],
});
box.start();

for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"] as const) {
  process.on(signal, async () => {
    await agents.stopAll();
    process.exit(0);
  });
}

const agent = await box.exec(["claude"]);
const { stdout } = agent;
if (stdout) {
  for await (const chunk of stdout) {
    process.stdout.write(chunk);
  }
}
await new Promise(() => undefined);

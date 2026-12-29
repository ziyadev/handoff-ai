import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { handleComputerRoute } from "../src/local/computer.ts";
import {
  coreUsage,
  linuxBattery,
  macBattery,
  readComputerMetrics,
  windowsBattery,
} from "../src/local/computer-metrics.ts";
import { installPolyfills } from "../src/local/platform/polyfills.ts";

// This computer's vital signs for apps (local/computer-metrics.ts): each
// OS's battery output read, CPU use per core between two samples, and one
// real reading through the service-secret route.

installPolyfills();

const root = mkdtempSync(join(tmpdir(), "handoff-metrics-"));
afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});
const SECRET = "service-secret-for-tests";

describe("battery readers", () => {
  test("a Linux battery folder: capacity and status", () => {
    const dir = join(root, "power");
    mkdirSync(join(dir, "BAT0"), { recursive: true });
    mkdirSync(join(dir, "AC"), { recursive: true });
    writeFileSync(join(dir, "BAT0", "capacity"), "76\n");
    writeFileSync(join(dir, "BAT0", "status"), "Discharging\n");
    expect(linuxBattery(dir)).toEqual({ percent: 76, charging: false });
    writeFileSync(join(dir, "BAT0", "status"), "Charging\n");
    expect(linuxBattery(dir)).toEqual({ percent: 76, charging: true });
    expect(linuxBattery(join(root, "none"))).toBeNull();
  });

  test("pmset on a Mac", () => {
    expect(
      macBattery(
        "Now drawing from 'Battery Power'\n -InternalBattery-0 (id=123)\t87%; discharging; 4:12 remaining present: true"
      )
    ).toEqual({ percent: 87, charging: false });
    expect(macBattery(" -InternalBattery-0\t100%; charged; 0:00")).toEqual({
      percent: 100,
      charging: true,
    });
    expect(macBattery("Now drawing from 'AC Power'")).toBeNull();
  });

  test("Win32_Battery", () => {
    expect(windowsBattery("64,2\r\n")).toEqual({ percent: 64, charging: true });
    expect(windowsBattery("64,1")).toEqual({ percent: 64, charging: false });
    expect(windowsBattery("")).toBeNull();
  });
});

describe("CPU and one reading", () => {
  test("use per core between two samples", () => {
    expect(
      coreUsage(
        [
          { busy: 100, total: 1000 },
          { busy: 0, total: 0 },
        ],
        [
          { busy: 600, total: 2000 },
          { busy: 0, total: 0 },
        ]
      )
    ).toEqual([50, 0]);
  });

  test("a reading has cores, memory and at least one disk", async () => {
    const reading = await readComputerMetrics();
    expect(reading.cores.length).toBeGreaterThan(0);
    expect(reading.memory.total_gb).toBeGreaterThan(0);
    expect(reading.disks.length).toBeGreaterThan(0);
    expect(reading.cpuPercent).toBeGreaterThanOrEqual(0);
    expect(reading.cpuPercent).toBeLessThanOrEqual(100);
  });

  test("the route needs the service secret and GET", async () => {
    const options = { dataDir: root, serviceSecret: SECRET };
    const url = "http://runtime/computer/metrics";
    const denied = await handleComputerRoute(new Request(url), options);
    expect(denied?.status).toBe(401);
    const posted = await handleComputerRoute(
      new Request(url, {
        method: "POST",
        headers: { Authorization: `Bearer ${SECRET}` },
      }),
      options
    );
    expect(posted?.status).toBe(405);
    const ok = await handleComputerRoute(
      new Request(url, { headers: { Authorization: `Bearer ${SECRET}` } }),
      options
    );
    expect(ok?.status).toBe(200);
    const body = (await ok?.json()) as { cores: unknown[] };
    expect(body.cores.length).toBeGreaterThan(0);
  });
});

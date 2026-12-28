/**
 * A stand-in for the GitHub release the desktop app updates from: a local
 * `latest.json` announcing a newer version, and a small package signed with
 * a key made for this run (`tauri signer`). A debug build of the app points
 * its updater at it with HANDOFF_UPDATE_ENDPOINT / HANDOFF_UPDATE_PUBKEY
 * (src-tauri/src/updater.rs); release builds ignore both.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join, resolve } from "node:path";

const DESKTOP = resolve(import.meta.dirname, "..", "..");
const TAURI_CLI = join(DESKTOP, "node_modules", ".bin", "tauri");
/** The package is never installed (HANDOFF_UPDATE_FAKE_INSTALL): any bytes do. */
const PACKAGE_BYTES = 256 * 1024;

export interface FakeUpdates {
  close: () => void;
  endpoint: string;
  /** Requests the app made, by path ("/latest.json", "/package"). */
  hits: Map<string, number>;
  pubkey: string;
  version: string;
}

const tauri = (args: string[]) =>
  execFileSync(TAURI_CLI, args, {
    cwd: DESKTOP,
    encoding: "utf8",
    env: { ...process.env, CI: "true" },
    stdio: ["ignore", "pipe", "pipe"],
  });

/** Serves `version` with `notes` from `dir` on 127.0.0.1. */
export const startFakeUpdates = async (
  dir: string,
  version: string,
  notes: string
): Promise<FakeUpdates> => {
  mkdirSync(dir, { recursive: true });
  const key = join(dir, "update.key");
  tauri(["signer", "generate", "--ci", "-p", "", "-f", "-w", key]);
  const pubkey = readFileSync(`${key}.pub`, "utf8").trim();
  const packagePath = join(dir, "Handoff.AppImage");
  writeFileSync(packagePath, Buffer.alloc(PACKAGE_BYTES, 7));
  tauri([
    "signer",
    "sign",
    "-f",
    key,
    "-p",
    "",
    "--app-version",
    version,
    packagePath,
  ]);
  const signature = readFileSync(`${packagePath}.sig`, "utf8").trim();
  const bytes = readFileSync(packagePath);

  const hits = new Map<string, number>();
  const server = createServer((request, response) => {
    const path = request.url ?? "/";
    hits.set(path, (hits.get(path) ?? 0) + 1);
    if (path === "/package") {
      response.writeHead(200, {
        "content-length": bytes.length,
        "content-type": "application/octet-stream",
      });
      response.end(bytes);
      return;
    }
    if (path === "/latest.json") {
      const { port } = server.address() as AddressInfo;
      const platform = {
        signature,
        url: `http://127.0.0.1:${port}/package`,
      };
      response.writeHead(200, { "content-type": "application/json" });
      response.end(
        JSON.stringify({
          version,
          notes,
          pub_date: new Date().toISOString(),
          platforms: {
            "linux-x86_64": platform,
            "darwin-aarch64": platform,
            "darwin-x86_64": platform,
            "windows-x86_64": platform,
          },
        })
      );
      return;
    }
    response.writeHead(404);
    response.end();
  });
  await new Promise<void>((done) => {
    server.listen(0, "127.0.0.1", done);
  });
  const { port } = server.address() as AddressInfo;
  return {
    close: () => server.close(),
    endpoint: `http://127.0.0.1:${port}/latest.json`,
    hits,
    pubkey,
    version,
  };
};

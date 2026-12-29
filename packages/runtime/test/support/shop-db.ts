/**
 * Real databases for the database-source tests and the desktop e2e
 * (apps/desktop/e2e/db-analytics.ts): a small shop (customers, products,
 * orders, order items) seeded the same way into SQLite, Postgres and
 * MySQL/MariaDB, and a fingerprint of everything in it to prove it was
 * never changed.
 *
 * - SQLite: a file, with bun:sqlite.
 * - Postgres: `HANDOFF_TEST_POSTGRES_URL` (a superuser URL), else a
 *   throwaway cluster from the computer's own `initdb` / `pg_ctl` (PATH or
 *   /usr/lib/postgresql/<v>/bin; as the `postgres` user when run as root).
 * - MySQL: `HANDOFF_TEST_MYSQL_URL` (a root URL, e.g. a docker mysql:8 in
 *   CI), else a throwaway MariaDB/MySQL from `mariadb-install-db`.
 * Each starter answers null when it can't; tests skip then, unless
 * `HANDOFF_REQUIRE_DB_TESTS=1` (CI), where that's a failure.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const SHOP_OWNER = { user: "shop_owner", password: "owner-pass-1" };
export const SHOP_READER = { user: "handoff_ro", password: "reader-pass-1" };
export const SHOP_DATABASE = "shop";
const ADMIN_PASSWORD = "admin-pass-1";

const DAY_MS = 86_400_000;
const DAYS = 30;

/** A small deterministic PRNG, so every database gets the same shop. */
const random = (seed: number) => {
  let state = seed;
  return () => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return state / 2_147_483_648;
  };
};

export interface ShopData {
  customers: {
    city: string;
    created_at: string;
    email: string;
    id: number;
    name: string;
  }[];
  order_items: {
    id: number;
    order_id: number;
    product_id: number;
    quantity: number;
    unit_price: number;
  }[];
  orders: {
    created_at: string;
    customer_id: number;
    id: number;
    status: string;
    total: number;
  }[];
  products: { category: string; id: number; name: string; price: number }[];
}

const PRODUCTS: [string, string, number][] = [
  ["Espresso beans 1kg", "Coffee", 24.5],
  ["Filter papers", "Brewing", 4.25],
  ["Pour-over kettle", "Brewing", 49],
  ["Ceramic mug", "Cups", 12],
  ["Travel tumbler", "Cups", 22],
  ["Decaf blend 500g", "Coffee", 14.75],
  ["Hand grinder", "Brewing", 79],
  ["Oat milk 1L", "Milk", 3.5],
  ["Cold brew kit", "Brewing", 35],
  ["House blend 250g", "Coffee", 9.9],
  ["Gift card", "Gifts", 50],
  ["Barista apron", "Gifts", 28],
];

const CITIES = ["Riyadh", "Jeddah", "Dammam", "Casablanca", "Rabat", "Dubai"];
const NAMES = [
  "Amina",
  "Omar",
  "Layla",
  "Yusuf",
  "Sara",
  "Karim",
  "Nadia",
  "Hassan",
  "Lina",
  "Tariq",
  "Maya",
  "Samir",
  "Huda",
  "Rami",
  "Zainab",
  "Adam",
];
const STATUSES = ["paid", "paid", "paid", "shipped", "refunded"];

const isoDay = (time: number): string =>
  new Date(time).toISOString().slice(0, 10);

/**
 * The shop, with orders over the last 30 days up to `today` (UTC midnight).
 * Revenue counts orders that aren't refunded.
 */
export const shopData = (today = Date.now()): ShopData => {
  const next = random(42);
  const start = Math.floor(today / DAY_MS) * DAY_MS - (DAYS - 1) * DAY_MS;
  const products = PRODUCTS.map(([name, category, price], index) => ({
    id: index + 1,
    name,
    category,
    price,
  }));
  const customers = Array.from({ length: 40 }, (_, index) => ({
    id: index + 1,
    name: `${NAMES[index % NAMES.length]} ${String.fromCharCode(65 + (index % 26))}.`,
    email: `customer${index + 1}@example.com`,
    city: CITIES[index % CITIES.length] ?? "Riyadh",
    created_at: `${isoDay(start - (index + 5) * DAY_MS)} 09:00:00`,
  }));
  const orders: ShopData["orders"] = [];
  const items: ShopData["order_items"] = [];
  for (let day = 0; day < DAYS; day += 1) {
    const count = 4 + Math.floor(next() * 8);
    for (let n = 0; n < count; n += 1) {
      const id = orders.length + 1;
      const lines = 1 + Math.floor(next() * 3);
      let total = 0;
      for (let line = 0; line < lines; line += 1) {
        const product =
          products[Math.floor(next() * products.length)] ?? products[0];
        if (!product) {
          continue;
        }
        const quantity = 1 + Math.floor(next() * 3);
        total += quantity * product.price;
        items.push({
          id: items.length + 1,
          order_id: id,
          product_id: product.id,
          quantity,
          unit_price: product.price,
        });
      }
      const hour = String(8 + Math.floor(next() * 12)).padStart(2, "0");
      orders.push({
        id,
        customer_id: 1 + Math.floor(next() * customers.length),
        status: STATUSES[Math.floor(next() * STATUSES.length)] ?? "paid",
        created_at: `${isoDay(start + day * DAY_MS)} ${hour}:15:00`,
        total: Math.round(total * 100) / 100,
      });
    }
  }
  return { products, customers, orders, order_items: items };
};

/** What the analytics app should show, worked out from the data itself. */
export const shopTruth = (data: ShopData) => {
  const paid = data.orders.filter((order) => order.status !== "refunded");
  const revenue =
    Math.round(paid.reduce((sum, order) => sum + order.total, 0) * 100) / 100;
  const byDay = new Map<string, number>();
  for (const order of paid) {
    const day = order.created_at.slice(0, 10);
    byDay.set(day, (byDay.get(day) ?? 0) + order.total);
  }
  const paidIds = new Set(paid.map((order) => order.id));
  const byProduct = new Map<number, number>();
  for (const item of data.order_items) {
    if (paidIds.has(item.order_id)) {
      byProduct.set(
        item.product_id,
        (byProduct.get(item.product_id) ?? 0) + item.quantity * item.unit_price
      );
    }
  }
  const top = [...byProduct.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([id, amount]) => ({
      name: data.products.find((product) => product.id === id)?.name ?? "",
      revenue: Math.round(amount * 100) / 100,
    }));
  return {
    revenue,
    orders: paid.length,
    averageOrder: Math.round((revenue / paid.length) * 100) / 100,
    days: byDay.size,
    topProduct: top[0]?.name ?? "",
    top,
  };
};

const DDL = (money: string, time: string) => [
  `create table customers (id integer primary key, name varchar(80) not null, email varchar(120) not null, city varchar(40) not null, created_at ${time} not null)`,
  `create table products (id integer primary key, name varchar(80) not null, category varchar(40) not null, price ${money} not null)`,
  `create table orders (id integer primary key, customer_id integer not null references customers(id), status varchar(20) not null, created_at ${time} not null, total ${money} not null)`,
  `create table order_items (id integer primary key, order_id integer not null references orders(id), product_id integer not null references products(id), quantity integer not null, unit_price ${money} not null)`,
];

const TABLES: (keyof ShopData)[] = [
  "customers",
  "products",
  "orders",
  "order_items",
];

/** `insert ... values (...), (...)` statements of at most 200 rows. */
const inserts = (
  data: ShopData,
  quoteText: (value: string) => string
): string[] => {
  const out: string[] = [];
  for (const table of TABLES) {
    const rows = data[table] as Record<string, string | number>[];
    const columns = Object.keys(rows[0] ?? {});
    for (let at = 0; at < rows.length; at += 200) {
      const values = rows
        .slice(at, at + 200)
        .map(
          (row) =>
            `(${columns
              .map((column) => {
                const value = row[column];
                return typeof value === "number"
                  ? String(value)
                  : quoteText(String(value));
              })
              .join(", ")})`
        )
        .join(", ");
      out.push(`insert into ${table} (${columns.join(", ")}) values ${values}`);
    }
  }
  return out;
};

const sqlText = (value: string): string => `'${value.replaceAll("'", "''")}'`;

// ---- SQLite -------------------------------------------------------------------------

/** A fresh SQLite shop at `file` (WAL, as a live app would have it). */
export const seedSqliteShop = async (
  file: string,
  data = shopData()
): Promise<void> => {
  const { Database } = await import("bun:sqlite");
  rmSync(file, { force: true });
  const db = new Database(file, { create: true });
  db.exec("PRAGMA journal_mode = WAL");
  for (const statement of [
    ...DDL("numeric", "text"),
    ...inserts(data, sqlText),
  ]) {
    db.exec(statement);
  }
  db.close();
};

/** Every row of every table, hashed (and the file's bytes, for SQLite). */
export const sqliteFingerprint = async (file: string): Promise<string> => {
  const { Database } = await import("bun:sqlite");
  const db = new Database(file, { readonly: true });
  const hash = createHash("sha256");
  for (const table of TABLES) {
    const rows = db.query(`select * from ${table} order by id`).all();
    hash.update(`${table}:${JSON.stringify(rows)}`);
  }
  const schema = db.query("select sql from sqlite_master order by name").all();
  hash.update(JSON.stringify(schema));
  db.close();
  return hash.digest("hex");
};

// ---- Free ports and binaries ----------------------------------------------------------

export const freePort = (): Promise<number> =>
  new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      server.close(() => resolve(port));
    });
  });

const onPath = (name: string): string | null => {
  const found = spawnSync("sh", ["-c", `command -v ${name}`], {
    encoding: "utf8",
  });
  return found.status === 0 ? found.stdout.trim() : null;
};

const postgresBin = (): string | null => {
  const initdb = onPath("initdb");
  if (initdb) {
    return join(initdb, "..");
  }
  const root = "/usr/lib/postgresql";
  if (!existsSync(root)) {
    return null;
  }
  const versions = readdirSync(root).sort((a, b) => Number(b) - Number(a));
  for (const version of versions) {
    const bin = join(root, version, "bin");
    if (existsSync(join(bin, "initdb"))) {
      return bin;
    }
  }
  return null;
};

const isRoot = (): boolean => process.getuid?.() === 0;

/** Runs a command, as `user` when we're root (servers refuse to run as root). */
const runAs = (user: string | null, command: string, args: string[]) => {
  const [cmd, all] =
    user && isRoot()
      ? ["runuser", ["-u", user, "--", command, ...args]]
      : [command, args];
  const result = spawnSync(cmd as string, all as string[], {
    encoding: "utf8",
  });
  if (result.status !== 0) {
    throw new Error(
      `${command} ${args.join(" ")} failed: ${result.stderr || result.stdout}`
    );
  }
  return result.stdout;
};

export const requireDbTests = (): boolean =>
  process.env.HANDOFF_REQUIRE_DB_TESTS === "1";

// ---- Postgres -----------------------------------------------------------------------

export interface RunningServer {
  /** Runs SQL as an admin (tests: seed, fingerprint, break things). */
  admin: (sql: string) => Promise<Record<string, unknown>[]>;
  /** The shop's owner (the "other app"): can write. */
  owner: {
    database: string;
    host: string;
    password: string;
    port: number;
    user: string;
  };
  /** A read-only user made the way Handoff suggests. */
  reader: {
    database: string;
    host: string;
    password: string;
    port: number;
    user: string;
  };
  stop: () => Promise<void>;
}

/** The read-only user Handoff suggests for Postgres (databases.ts readOnlyUserSql has the same). */
const postgresReaderSql = (
  database: string,
  user: string,
  password: string
) => [
  `create role ${user} login password ${sqlText(password)}`,
  `grant connect on database ${database} to ${user}`,
  `grant usage on schema public to ${user}`,
  `grant select on all tables in schema public to ${user}`,
  `alter role ${user} set default_transaction_read_only = on`,
];

export const startPostgres = async (
  dir: string
): Promise<RunningServer | null> => {
  const { default: postgres } = await import("postgres");
  const fromEnv = process.env.HANDOFF_TEST_POSTGRES_URL;
  let stopServer = (): Promise<void> => Promise.resolve();
  let adminUrl: string;
  let host = "127.0.0.1";
  let port: number;
  if (fromEnv) {
    adminUrl = fromEnv;
    const url = new URL(fromEnv);
    host = url.hostname;
    port = Number(url.port || 5432);
  } else {
    const bin = postgresBin();
    if (!bin) {
      return null;
    }
    port = await freePort();
    const user = isRoot() ? "postgres" : null;
    // As root the server runs as postgres, which must reach its folder:
    // one under the system's temp folder, not inside a private one.
    const work = user ? mkdtempSync(join(tmpdir(), "handoff-pg-")) : dir;
    const data = join(work, "pg-data");
    rmSync(work, { recursive: true, force: true });
    mkdirSync(work, { recursive: true });
    chmodSync(work, 0o777);
    const pwfile = join(work, "pw");
    writeFileSync(pwfile, ADMIN_PASSWORD, { mode: 0o644 });
    runAs(user, join(bin, "initdb"), [
      "-D",
      data,
      "-U",
      "postgres",
      "--auth-local=trust",
      "--auth-host=scram-sha-256",
      `--pwfile=${pwfile}`,
      "-E",
      "UTF8",
      "--no-sync",
    ]);
    runAs(user, join(bin, "pg_ctl"), [
      "-D",
      data,
      "-l",
      join(work, "pg.log"),
      "-w",
      "-t",
      "60",
      "-o",
      `-p ${port} -k ${work} -c listen_addresses=127.0.0.1 -c fsync=off`,
      "start",
    ]);
    adminUrl = `postgres://postgres:${ADMIN_PASSWORD}@127.0.0.1:${port}/postgres`;
    stopServer = () => {
      runAs(user, join(bin, "pg_ctl"), [
        "-D",
        data,
        "-m",
        "immediate",
        "-w",
        "stop",
      ]);
      if (work !== dir) {
        rmSync(work, { recursive: true, force: true });
      }
      return Promise.resolve();
    };
  }
  const root = postgres(adminUrl, { max: 1, onnotice: () => undefined });
  await root.unsafe(`drop database if exists ${SHOP_DATABASE}`);
  for (const role of [SHOP_OWNER.user, SHOP_READER.user]) {
    // biome-ignore lint/performance/noAwaitInLoops: statements run in order on one connection.
    await root.unsafe(`drop role if exists ${role}`);
  }
  await root.unsafe(
    `create role ${SHOP_OWNER.user} login password ${sqlText(SHOP_OWNER.password)}`
  );
  await root.unsafe(
    `create database ${SHOP_DATABASE} owner ${SHOP_OWNER.user}`
  );
  await root.end();
  const shopAdminUrl = new URL(adminUrl);
  shopAdminUrl.pathname = `/${SHOP_DATABASE}`;
  const admin = postgres(shopAdminUrl.toString(), {
    max: 1,
    onnotice: () => undefined,
  });
  const owner = postgres({
    host,
    port,
    database: SHOP_DATABASE,
    username: SHOP_OWNER.user,
    password: SHOP_OWNER.password,
    max: 1,
    onnotice: () => undefined,
  });
  const data = shopData();
  for (const statement of [
    ...DDL("numeric(10,2)", "timestamp"),
    ...inserts(data, sqlText),
  ]) {
    // biome-ignore lint/performance/noAwaitInLoops: statements run in order on one connection.
    await owner.unsafe(statement);
  }
  await owner.end();
  for (const statement of postgresReaderSql(
    SHOP_DATABASE,
    SHOP_READER.user,
    SHOP_READER.password
  )) {
    // biome-ignore lint/performance/noAwaitInLoops: statements run in order on one connection.
    await admin.unsafe(statement);
  }
  return {
    owner: { host, port, database: SHOP_DATABASE, ...SHOP_OWNER },
    reader: { host, port, database: SHOP_DATABASE, ...SHOP_READER },
    admin: async (sql) =>
      (await admin.unsafe(sql)) as unknown as Record<string, unknown>[],
    stop: async () => {
      await admin.end({ timeout: 2 });
      await stopServer();
    },
  };
};

/** Every row of the shop's tables and its schema, hashed (Postgres). */
export const postgresFingerprint = async (
  server: RunningServer
): Promise<string> => {
  const hash = createHash("sha256");
  for (const table of TABLES) {
    // biome-ignore lint/performance/noAwaitInLoops: statements run in order on one connection.
    const [row] = await server.admin(
      `select count(*)::int as n, coalesce(md5(string_agg(t::text, '|' order by t.id)), '') as h from ${table} t`
    );
    hash.update(`${table}:${String(row?.n)}:${String(row?.h)}`);
  }
  const schema = await server.admin(
    "select table_name, column_name, data_type from information_schema.columns where table_schema = 'public' order by 1, 2"
  );
  hash.update(JSON.stringify(schema));
  return hash.digest("hex");
};

// ---- MySQL / MariaDB ------------------------------------------------------------------

/** The read-only user Handoff suggests for MySQL. */
const mysqlReaderSql = (database: string, user: string, password: string) => [
  `create user '${user}'@'%' identified by ${sqlText(password)}`,
  `grant select on ${database}.* to '${user}'@'%'`,
];

const startLocalMysql = async (
  dir: string
): Promise<{
  port: number;
  root: { password: string; user: string };
  stop: () => Promise<void>;
} | null> => {
  const install = onPath("mariadb-install-db") ?? onPath("mysql_install_db");
  const daemon =
    onPath("mariadbd") ??
    onPath("mysqld") ??
    (existsSync("/usr/sbin/mariadbd") ? "/usr/sbin/mariadbd" : null);
  if (!(install && daemon)) {
    return null;
  }
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  chmodSync(dir, 0o777);
  const data = join(dir, "data");
  const user = isRoot() ? "mysql" : null;
  runAs(user, install, [
    `--datadir=${data}`,
    "--auth-root-authentication-method=normal",
    "--skip-test-db",
  ]);
  const port = await freePort();
  const socket = join(dir, "mysql.sock");
  const { spawn } = await import("node:child_process");
  const args = [
    `--datadir=${data}`,
    `--port=${port}`,
    `--socket=${socket}`,
    "--bind-address=127.0.0.1",
    `--pid-file=${join(dir, "mysql.pid")}`,
    "--skip-grant-tables=0",
    `--log-error=${join(dir, "mysql.log")}`,
  ];
  const child = user
    ? spawn("runuser", ["-u", user, "--", daemon, ...args], { stdio: "ignore" })
    : spawn(daemon, args, { stdio: "ignore" });
  const { createConnection } = await import("mysql2/promise");
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    try {
      // biome-ignore lint/performance/noAwaitInLoops: waiting for the server to come up.
      const probe = await createConnection({
        host: "127.0.0.1",
        port,
        user: "root",
      });
      await probe.query(
        `alter user 'root'@'localhost' identified by 'root-pass-1'`
      );
      await probe.query(
        `create user if not exists 'root'@'127.0.0.1' identified by 'root-pass-1'`
      );
      await probe.query(
        `grant all privileges on *.* to 'root'@'127.0.0.1' with grant option`
      );
      await probe.end();
      return {
        port,
        root: { user: "root", password: "root-pass-1" },
        stop: async () => {
          child.kill("SIGTERM");
          await new Promise((resolve) => child.once("exit", resolve));
        },
      };
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }
  child.kill("SIGKILL");
  throw new Error(
    `MariaDB didn't start: ${existsSync(join(dir, "mysql.log")) ? readFileSync(join(dir, "mysql.log"), "utf8").slice(-1500) : ""}`
  );
};

export const startMysql = async (
  dir: string
): Promise<RunningServer | null> => {
  const { createConnection } = await import("mysql2/promise");
  const fromEnv = process.env.HANDOFF_TEST_MYSQL_URL;
  let host = "127.0.0.1";
  let port: number;
  let root: { password: string; user: string };
  let stopServer = (): Promise<void> => Promise.resolve();
  if (fromEnv) {
    const url = new URL(fromEnv);
    host = url.hostname;
    port = Number(url.port || 3306);
    root = {
      user: decodeURIComponent(url.username),
      password: decodeURIComponent(url.password),
    };
  } else {
    const local = await startLocalMysql(dir);
    if (!local) {
      return null;
    }
    ({ port, root } = local);
    stopServer = local.stop;
  }
  const admin = await createConnection({
    host,
    port,
    ...root,
    multipleStatements: false,
  });
  await admin.query(`drop database if exists ${SHOP_DATABASE}`);
  for (const user of [SHOP_OWNER.user, SHOP_READER.user]) {
    // biome-ignore lint/performance/noAwaitInLoops: statements run in order on one connection.
    await admin.query(`drop user if exists '${user}'@'%'`);
  }
  await admin.query(`create database ${SHOP_DATABASE}`);
  await admin.query(
    `create user '${SHOP_OWNER.user}'@'%' identified by ${sqlText(SHOP_OWNER.password)}`
  );
  await admin.query(
    `grant all privileges on ${SHOP_DATABASE}.* to '${SHOP_OWNER.user}'@'%'`
  );
  for (const statement of mysqlReaderSql(
    SHOP_DATABASE,
    SHOP_READER.user,
    SHOP_READER.password
  )) {
    // biome-ignore lint/performance/noAwaitInLoops: statements run in order on one connection.
    await admin.query(statement);
  }
  await admin.query(`use ${SHOP_DATABASE}`);
  const data = shopData();
  for (const statement of [
    ...DDL("decimal(10,2)", "datetime"),
    ...inserts(data, sqlText),
  ]) {
    // biome-ignore lint/performance/noAwaitInLoops: statements run in order on one connection.
    await admin.query(statement);
  }
  return {
    owner: { host, port, database: SHOP_DATABASE, ...SHOP_OWNER },
    reader: { host, port, database: SHOP_DATABASE, ...SHOP_READER },
    admin: async (sql) => {
      const [rows] = await admin.query(sql);
      return Array.isArray(rows) ? (rows as Record<string, unknown>[]) : [];
    },
    stop: async () => {
      await admin.end();
      await stopServer();
    },
  };
};

/** Every row of the shop's tables and its schema, hashed (MySQL). */
export const mysqlFingerprint = async (
  server: RunningServer
): Promise<string> => {
  const hash = createHash("sha256");
  for (const table of TABLES) {
    // biome-ignore lint/performance/noAwaitInLoops: statements run in order on one connection.
    const rows = await server.admin(
      `select * from ${SHOP_DATABASE}.${table} order by id`
    );
    hash.update(`${table}:${JSON.stringify(rows)}`);
  }
  const schema = await server.admin(
    `select table_name, column_name, data_type from information_schema.columns where table_schema = '${SHOP_DATABASE}' order by 1, 2`
  );
  hash.update(JSON.stringify(schema));
  return hash.digest("hex");
};

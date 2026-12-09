import EmbeddedPostgres from "embedded-postgres";
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";

const DEFAULT_DB_NAME = "jewellery_billing";
const DEFAULT_PORT = 5432;

function readEnvDatabaseUrl(cwd = process.cwd()) {
  if (process.env.DATABASE_URL) {
    return process.env.DATABASE_URL;
  }
  const envPath = path.resolve(cwd, ".env");
  if (!fs.existsSync(envPath)) {
    return null;
  }
  const lines = fs.readFileSync(envPath, "utf8").split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const match = trimmed.match(/^DATABASE_URL\s*=\s*(.+)$/);
    if (match) {
      return match[1].trim().replace(/^['"]|['"]$/g, "");
    }
  }
  return null;
}

export function getDatabaseTarget(cwd = process.cwd()) {
  const rawUrl = readEnvDatabaseUrl(cwd);
  if (!rawUrl) {
    return {
      isLocalDefault: true,
      host: "127.0.0.1",
      port: DEFAULT_PORT,
      dbName: DEFAULT_DB_NAME,
    };
  }

  try {
    const parsed = new URL(rawUrl);
    const port = parsed.port ? Number(parsed.port) : DEFAULT_PORT;
    const isLocalHost =
      parsed.hostname === "localhost" ||
      parsed.hostname === "127.0.0.1" ||
      parsed.hostname === "::1";
    const dbName = parsed.pathname.replace(/^\//, "") || DEFAULT_DB_NAME;

    return {
      isLocalDefault: isLocalHost && port === DEFAULT_PORT,
      host: parsed.hostname,
      port,
      dbName,
    };
  } catch {
    return {
      isLocalDefault: true,
      host: "127.0.0.1",
      port: DEFAULT_PORT,
      dbName: DEFAULT_DB_NAME,
    };
  }
}

function tryConnect(host, port, timeoutMs = 800) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host, port });
    const done = (result) => {
      socket.removeAllListeners();
      socket.destroy();
      resolve(result);
    };
    socket.setTimeout(timeoutMs);
    socket.once("connect", () => done(true));
    socket.once("timeout", () => done(false));
    socket.once("error", () => done(false));
  });
}

export async function isPortOpen(port = DEFAULT_PORT) {
  if (await tryConnect("127.0.0.1", port)) {
    return true;
  }
  return tryConnect("::1", port);
}

function waitForChildExit(proc, timeoutMs = 5000) {
  if (!proc || proc.exitCode !== null || proc.signalCode !== null) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, timeoutMs);
    proc.once("exit", () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

function runPgCtlStop(pgCtlPath, dbDir) {
  return new Promise((resolve) => {
    const child = spawn(pgCtlPath, ["stop", "-D", dbDir, "-m", "fast", "-w"], {
      stdio: "ignore",
    });
    const timer = setTimeout(() => {
      child.kill();
      resolve(false);
    }, 6000);
    child.once("exit", (code) => {
      clearTimeout(timer);
      resolve(code === 0);
    });
    child.once("error", () => {
      clearTimeout(timer);
      resolve(false);
    });
  });
}

export async function startEmbeddedPostgres({
  cwd = process.cwd(),
  port = DEFAULT_PORT,
  dbName = DEFAULT_DB_NAME,
} = {}) {
  const dbDir = path.resolve(cwd, ".pgdata");
  console.log("Initializing embedded postgres at:", dbDir);

  const pg = new EmbeddedPostgres({
    databaseDir: dbDir,
    user: "postgres",
    password: "password",
    port,
    persistent: true,
  });

  const pgVersionFile = path.join(dbDir, "PG_VERSION");
  if (!fs.existsSync(pgVersionFile)) {
    await pg.initialise();
    console.log("Postgres initialized.");
  }

  await pg.start();
  console.log(`Postgres started on port ${port}!`);

  const client = pg.getPgClient("postgres");
  try {
    await client.connect();
    const res = await client.query(
      "SELECT 1 FROM pg_database WHERE datname = $1",
      [dbName]
    );
    if (res.rowCount === 0) {
      await pg.createDatabase(dbName);
      console.log(`Created database: ${dbName}`);
    } else {
      console.log(`Database ${dbName} already exists.`);
    }
  } finally {
    await client.end().catch(() => {});
  }

  let stopped = false;
  const stopCleanly = async () => {
    if (stopped) return;
    stopped = true;
    const proc = pg.process;
    if (!proc) return;

    const binDir = proc.spawnfile ? path.dirname(proc.spawnfile) : null;
    const pgCtlName = process.platform === "win32" ? "pg_ctl.exe" : "pg_ctl";
    const pgCtlPath = binDir ? path.join(binDir, pgCtlName) : null;

    if (pgCtlPath && fs.existsSync(pgCtlPath)) {
      const ok = await runPgCtlStop(pgCtlPath, dbDir);
      if (ok) {
        await waitForChildExit(proc, 3000);
        pg.process = undefined;
        return;
      }
    }

    await pg.stop();
  };

  return { pg, dbDir, stopCleanly };
}

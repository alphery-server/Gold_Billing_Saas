import { spawn } from "node:child_process";
import path from "node:path";
import {
  getDatabaseTarget,
  isPortOpen,
  startEmbeddedPostgres,
} from "./pg-utils.mjs";

async function main() {
  const target = getDatabaseTarget();
  let dbHandle = null;

  if (target.isLocalDefault) {
    const portAlreadyOpen = await isPortOpen(target.port);
    if (!portAlreadyOpen) {
      dbHandle = await startEmbeddedPostgres({
        port: target.port,
        dbName: target.dbName,
      });
    } else {
      console.log(`PostgreSQL already running on localhost:${target.port}.`);
    }
  }

  const nextBin = path.resolve(
    process.cwd(),
    "node_modules",
    "next",
    "dist",
    "bin",
    "next"
  );
  const nextArgs = [nextBin, "dev", ...process.argv.slice(2)];
  const nextProc = spawn(process.execPath, nextArgs, {
    stdio: "inherit",
    env: process.env,
  });

  let shuttingDown = false;
  const cleanup = async (exitCode = 0) => {
    if (shuttingDown) return;
    shuttingDown = true;

    if (nextProc.exitCode === null && nextProc.signalCode === null) {
      nextProc.kill("SIGTERM");
    }
    if (dbHandle) {
      await dbHandle.stopCleanly().catch(() => {});
    }
    process.exit(exitCode);
  };

  process.on("SIGINT", () => cleanup(0));
  process.on("SIGTERM", () => cleanup(0));

  nextProc.on("exit", async (code) => {
    await cleanup(code ?? 0);
  });
}

main().catch((err) => {
  console.error("Failed to start development server:", err);
  process.exit(1);
});

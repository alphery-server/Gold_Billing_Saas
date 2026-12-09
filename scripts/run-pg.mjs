import { isPortOpen, startEmbeddedPostgres } from "./pg-utils.mjs";

async function main() {
  if (await isPortOpen(5432)) {
    console.log("PostgreSQL is already accepting connections on port 5432.");
    return;
  }

  const { stopCleanly } = await startEmbeddedPostgres();
  console.log("Embedded PostgreSQL is ready and running.");

  const shutdown = async () => {
    console.log("\nStopping Embedded PostgreSQL...");
    await stopCleanly();
    process.exit(0);
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);

  // Keep alive until interrupted
  setInterval(() => {}, 10000);
}

main().catch((err) => {
  console.error("Failed to start Embedded PostgreSQL:", err);
  process.exit(1);
});

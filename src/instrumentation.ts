// Runs once when the Next.js server starts: starts the hourly automatic ERP sync check.
// The import sits inside the Node.js branch so the edge build never bundles the database driver.
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { startAutoSync } = await import("./lib/connectors/autosync");
    startAutoSync();
  }
}

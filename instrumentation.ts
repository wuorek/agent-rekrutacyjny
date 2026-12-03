export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { db } = await import("./lib/db");
    db();
    // Keep retention active on a running server even when nobody opens the application.
    const timer = setInterval(() => {
      try {
        db();
      } catch {
        console.error(JSON.stringify({ level: "error", event: "message_retention_failed" }));
      }
    }, 60 * 60_000);
    timer.unref();
  }
}

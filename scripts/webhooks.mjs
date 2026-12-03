// Starts `stripe listen` with the SAME key the app uses (from .env.local), so the CLI can never
// be pointed at a different Stripe account or sandbox than the app.
// Usage: npm run webhooks
import { spawn } from "node:child_process";

const key = process.env.STRIPE_SECRET_KEY;
if (!key?.startsWith("sk_test_")) {
  console.error("Put your sandbox key (sk_test_...) in .env.local first.");
  process.exit(1);
}
const events = [
  "checkout.session.completed",
  "billing.credit_grant.created",
  "invoice.finalized",
  "invoice.paid",
  "invoice.payment_succeeded",
].join(",");
const port = process.env.PORT ?? "3000";
const args = ["listen", "--api-key", key, "--events", events, "--forward-to", `localhost:${port}/api/webhook`];

console.log(`Forwarding ${events.split(",").length} Stripe event types to localhost:${port}/api/webhook`);
console.log("Copy the whsec_... secret below into STRIPE_WEBHOOK_SECRET in .env.local (once).\n");
const child = spawn("stripe", args, { stdio: "inherit", shell: process.platform === "win32" });
child.on("error", () => {
  console.error("Could not start the Stripe CLI. Install it: winget install --id Stripe.StripeCli -e");
  process.exit(1);
});
child.on("exit", (code) => process.exit(code ?? 0));

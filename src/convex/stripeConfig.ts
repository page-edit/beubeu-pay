import { query } from "./_generated/server";

/**
 * Publishable configuration for the browser. This is the ONLY Stripe value
 * safe to expose client-side; the secret key never leaves the server.
 * Read at request time from server env so it can be set via the Keys UI,
 * without needing a rebuild or hard-coded VITE_ var.
 */
export const get = query({
  args: {},
  handler: async () => {
    return {
      publishableKey:
        process.env.PAYMENT_PUBLIC_KEY ?? process.env.STRIPE_PUBLISHABLE_KEY ?? null,
      configured: Boolean(
        process.env.PAYMENT_SECRET_KEY ?? process.env.STRIPE_SECRET_KEY,
      ),
    };
  },
});

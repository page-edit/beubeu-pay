import { v } from "convex/values";
import { mutation } from "./_generated/server";
import { getAuthUserId } from "@convex-dev/auth/server";

/**
 * Demo payment gateway: lets the app run a complete premium-unlock flow
 * without live Stripe keys. Requires sign-in and records the payment so it
 * appears in the admin dashboard exactly like a real one.
 */
export const confirmDemoPayment = mutation({
  args: { email: v.optional(v.string()) },
  handler: async (ctx, { email }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Connexion requise");

    const reference = `demo_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    const existing = await ctx.db
      .query("payments")
      .withIndex("by_reference", (q) => q.eq("reference", reference))
      .filter((q) => q.eq(q.field("provider"), "demo"))
      .first();
    if (existing) return existing.reference;

    const now = Date.now();
    await ctx.db.insert("payments", {
      provider: "demo",
      reference,
      userId,
      email,
      amountTotal: 990,
      currency: "eur",
      status: "succeeded",
      cardBrand: "visa",
      cardLast4: "4242",
      createdAt: now,
    });

    const user = await ctx.db.get(userId);
    if (user) {
      const base = user.premiumUntil && user.premiumUntil > now ? user.premiumUntil : now;
      await ctx.db.patch(user._id, { premiumUntil: base + 30 * 24 * 3600 * 1000 });
    }
    return reference;
  },
});

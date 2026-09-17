import { v } from "convex/values";
import { internalQuery, internalMutation, internalAction, query } from "./_generated/server";
import { getAuthUserId } from "@convex-dev/auth/server";
import { vly } from "../lib/vly-integrations";

/** Find a payment by provider reference. */
export const getByReference = internalQuery({
  args: { provider: v.string(), reference: v.string() },
  handler: async (ctx, { provider, reference }) => {
    return await ctx.db
      .query("payments")
      .withIndex("by_reference", (q) => q.eq("reference", reference))
      .filter((q) => q.eq(q.field("provider"), provider))
      .first();
  },
});

/** Public: look up a receipt by payment reference. */
export const getReceipt = query({
  args: { reference: v.string() },
  handler: async (ctx, { reference }) => {
    return await ctx.db
      .query("payments")
      .withIndex("by_reference", (q) => q.eq("reference", reference))
      .first();
  },
});

/** Public: is the signed-in user premium right now. */
export const myPremium = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return false;
    const user = await ctx.db.get(userId);
    return !!user?.premiumUntil && user.premiumUntil > Date.now();
  },
});

/** Attach card brand / last4 to a payment record. */
export const patchCard = internalMutation({
  args: {
    reference: v.string(),
    cardBrand: v.optional(v.string()),
    cardLast4: v.optional(v.string()),
  },
  handler: async (ctx, { reference, cardBrand, cardLast4 }) => {
    const payment = await ctx.db
      .query("payments")
      .withIndex("by_reference", (q) => q.eq("reference", reference))
      .filter((q) => q.eq(q.field("provider"), "stripe"))
      .first();
    if (!payment) return null;
    await ctx.db.patch(payment._id, { cardBrand, cardLast4 });
    return payment._id;
  },
});

/** Record a completed payment and grant premium. */
export const recordSucceeded = internalMutation({
  args: {
    provider: v.string(),
    reference: v.string(),
    sessionId: v.optional(v.id("authSessions")),
    userId: v.optional(v.id("users")),
    email: v.optional(v.string()),
    amountTotal: v.number(),
    currency: v.string(),
    cardBrand: v.optional(v.string()),
    cardLast4: v.optional(v.string()),
  },
  handler: async (ctx, payment) => {
    const existing = await ctx.db
      .query("payments")
      .withIndex("by_reference", (q) => q.eq("reference", payment.reference))
      .filter((q) => q.eq(q.field("provider"), payment.provider))
      .first();
    if (existing) return existing._id;

    const now = Date.now();
    const paymentId = await ctx.db.insert("payments", {
      ...payment,
      status: "succeeded",
      createdAt: now,
    });

    // Grant premium for 2 months (60 days) to the paying session/user.
    if (payment.sessionId) {
      const session = await ctx.db.get(payment.sessionId);
      if (session?.userId) {
        const user = await ctx.db.get(session.userId);
        if (user) {
          const base = user.premiumUntil && user.premiumUntil > now ? user.premiumUntil : now;
          await ctx.db.patch(user._id, { premiumUntil: base + 60 * 24 * 3600 * 1000 });
        }
      }
    } else if (payment.userId) {
      const user = await ctx.db.get(payment.userId);
      if (user) {
        const base = user.premiumUntil && user.premiumUntil > now ? user.premiumUntil : now;
        await ctx.db.patch(user._id, { premiumUntil: base + 30 * 24 * 3600 * 1000 });
      }
    }
    return paymentId;
  },
});

/** Record a failed / canceled attempt. */
export const recordFailure = internalMutation({
  args: {
    provider: v.string(),
    reference: v.string(),
    sessionId: v.optional(v.id("authSessions")),
    userId: v.optional(v.id("users")),
    email: v.optional(v.string()),
    amountTotal: v.number(),
    currency: v.string(),
    status: v.string(), // "failed" | "canceled"
  },
  handler: async (ctx, payment) => {
    const existing = await ctx.db
      .query("payments")
      .withIndex("by_reference", (q) => q.eq("reference", payment.reference))
      .filter((q) => q.eq(q.field("provider"), payment.provider))
      .first();
    if (existing) return existing._id;
    return await ctx.db.insert("payments", {
      provider: payment.provider,
      reference: payment.reference,
      sessionId: payment.sessionId,
      userId: payment.userId,
      email: payment.email,
      amountTotal: payment.amountTotal,
      currency: payment.currency,
      status: payment.status,
      createdAt: Date.now(),
    });
  },
});

/** Send the receipt email via the platform email integration. */
export const sendReceipt = internalAction({
  args: {
    email: v.optional(v.string()),
    amountTotal: v.number(),
    currency: v.string(),
    reference: v.string(),
  },
  handler: async (ctx, { email, amountTotal, currency, reference }) => {
    if (!email) return { skipped: true as const };
    const formatted = (amountTotal / 100).toFixed(2);
    const result = await vly.email.send({
      to: email,
      subject: `Beubeuland — paiement confirmé (${formatted} ${currency.toUpperCase()})`,
      text:
        `Merci pour ton débloquage Beubeuland Premium !\n\n` +
        `Montant : ${formatted} ${currency.toUpperCase()}\n` +
        `Référence : ${reference}\n\n` +
        `Accès Premium actif 2 mois : toutes les vidéos, forum Premium par ville.\n\n` +
        `Beubeuland`,
      html:
        `<div style="font-family:system-ui,sans-serif;max-width:520px">` +
        `<h2 style="color:#a855f7">Beubeuland Premium 💜</h2>` +
        `<p>Merci ! Ton accès Premium est actif <b>2 mois</b>.</p>` +
        `<table style="width:100%;border-collapse:collapse">` +
        `<tr><td style="padding:6px 0;color:#666">Montant</td><td style="text-align:right"><b>${formatted} ${currency.toUpperCase()}</b></td></tr>` +
        `<tr><td style="padding:6px 0;color:#666">Référence</td><td style="text-align:right">${reference}</td></tr>` +
        `<tr><td style="padding:6px 0;color:#666">Statut</td><td style="text-align:right;color:#22c55e"><b>Payé</b></td></tr>` +
        `</table>` +
        `<p style="color:#888;font-size:12px;margin-top:24px">Aucune donnée bancaire n'est stockée. Beubeuland — contenu réservé aux 18+.</p>` +
        `</div>`,
    });
    return { sent: result.success, error: result.error };
  },
});

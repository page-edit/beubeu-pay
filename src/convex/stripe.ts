"use node";

import Stripe from "stripe";
import { v } from "convex/values";
import { action, internalAction } from "./_generated/server";
import { getAuthUserId } from "@convex-dev/auth/server";
import { internal } from "./_generated/api";
function getStripe(): Stripe {
  return new Stripe(process.env.STRIPE_SECRET_KEY ?? "", {
    apiVersion: "2025-10-29.clover" as Stripe.LatestApiVersion,
  });
}

/** Create a Stripe PaymentIntent for the Premium unlock. */
export const createPaymentIntent = action({
  args: {
    email: v.optional(v.string()),
    userId: v.optional(v.id("users")),
  },
  handler: async (ctx, args) => {
    if (!process.env.STRIPE_SECRET_KEY) {
      return { ok: false as const, error: "Stripe n'est pas configuré (STRIPE_SECRET_KEY manquante)." };
    }
    const intent = await getStripe().paymentIntents.create({
      amount: 300, // €3.00 — 2 mois d'accès Premium
      currency: "eur",
      automatic_payment_methods: { enabled: true },
      receipt_email: args.email,
      description: "Beubeuland Premium — 2 mois",
      metadata: {
        product: "beubeuland_premium_2m",
        userId: args.userId ?? "",
        email: args.email ?? "",
      },
    });
    return { ok: true as const, clientSecret: intent.client_secret, reference: intent.id };
  },
});

/** Client-side status check (used after 3-D Secure redirects). */
export const getIntentStatus = action({
  args: { reference: v.string() },
  handler: async (ctx, { reference }) => {
    if (!process.env.STRIPE_SECRET_KEY) return { status: "unknown" as const };
    const intent = await getStripe().paymentIntents.retrieve(reference);
    if (intent.status === "succeeded") {
      await ctx.runMutation(internal.payments.recordSucceeded, {
        provider: "stripe",
        reference,
        email: (intent.metadata.email as string) || undefined,
        amountTotal: intent.amount_received ?? intent.amount,
        currency: intent.currency,
        cardBrand: intent.latest_charge
          ? ((await getStripe().charges.retrieve(intent.latest_charge as string)).payment_method_details?.card?.brand ?? undefined)
          : undefined,
        cardLast4: intent.latest_charge
          ? ((await getStripe().charges.retrieve(intent.latest_charge as string)).payment_method_details?.card?.last4 ?? undefined)
          : undefined,
      });
      await ctx.runAction(internal.payments.sendReceipt, {
        email: (intent.metadata.email as string) || undefined,
        amountTotal: intent.amount,
        currency: intent.currency,
        reference,
      });
    }
    return { status: intent.status };
  },
});

/**
 * Verify a Stripe Checkout Session (Payment Link) after the customer is
 * redirected back to the platform. Grants Premium on success.
 */
export const verifyCheckoutSession = action({
  args: { sessionId: v.string(), expectedAmount: v.optional(v.number()) },
  handler: async (ctx, { sessionId, expectedAmount }) => {
    if (!process.env.STRIPE_SECRET_KEY) {
      return {
        ok: false as const,
        error: "Stripe n'est pas configuré (STRIPE_SECRET_KEY manquante).",
      };
    }
    let session: Stripe.Checkout.Session;
    try {
      session = await getStripe().checkout.sessions.retrieve(sessionId);
    } catch {
      return { ok: false as const, error: "Session de paiement introuvable." };
    }
    if (session.payment_status !== "paid") {
      return { ok: false as const, status: session.payment_status };
    }
    if (expectedAmount !== undefined && (session.amount_total ?? 0) !== expectedAmount) {
      return { ok: false as const, error: "Montant inattendu pour cette session de paiement." };
    }
    const userId = await getAuthUserId(ctx);
    const email = session.customer_details?.email ?? session.customer_email ?? undefined;
    const amountTotal = session.amount_total ?? 300;
    const currency = session.currency ?? "eur";
    await ctx.runMutation(internal.payments.recordSucceeded, {
      provider: "stripe",
      reference: session.id,
      userId: userId ?? undefined,
      email: email ?? undefined,
      amountTotal,
      currency,
    });
    await ctx.runAction(internal.payments.sendReceipt, {
      email: email ?? undefined,
      amountTotal,
      currency,
      reference: session.id,
    });
    return { ok: true as const };
  },
});

/** Webhook event handling (called from http.ts after signature verification). */
export const handleWebhookEvent = internalAction({
  args: { type: v.string(), reference: v.string(), email: v.optional(v.string()) },
  handler: async (ctx, { type, reference, email }) => {
    if (type === "payment_intent.succeeded") {
      const intent = await getStripe().paymentIntents.retrieve(reference);
      await ctx.runMutation(internal.payments.recordSucceeded, {
        provider: "stripe",
        reference,
        email: email ?? ((intent.metadata.email as string) || undefined),
        amountTotal: intent.amount,
        currency: intent.currency,
        cardBrand: undefined,
        cardLast4: undefined,
      });
      await ctx.runAction(internal.payments.sendReceipt, {
        email: email ?? ((intent.metadata.email as string) || undefined),
        amountTotal: intent.amount,
        currency: intent.currency,
        reference,
      });
    } else if (type === "payment_intent.payment_failed") {
      await ctx.runMutation(internal.payments.recordFailure, {
        provider: "stripe",
        reference,
        email,
        amountTotal: 300,
        currency: "eur",
        status: "failed",
      });
    } else if (type === "payment_intent.canceled") {
      await ctx.runMutation(internal.payments.recordFailure, {
        provider: "stripe",
        reference,
        email,
        amountTotal: 300,
        currency: "eur",
        status: "canceled",
      });
    }
    return { handled: true };
  },
});

/** Store card brand/last4 on a succeeded payment (webhook enrichment). */
export const enrichPaymentCard = internalAction({
  args: { reference: v.string(), chargeId: v.string() },
  handler: async (ctx, { reference, chargeId }) => {
    const charge = await getStripe().charges.retrieve(chargeId);
    const card = charge.payment_method_details?.card;
    if (card) {
      await ctx.runMutation(internal.payments.patchCard, {
        reference,
        cardBrand: card.brand ?? undefined,
        cardLast4: card.last4 ?? undefined,
      });
    }
    return { ok: true };
  },
});

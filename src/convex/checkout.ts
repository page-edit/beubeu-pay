"use node";

import Stripe from "stripe";
import { v } from "convex/values";
import { action, internalAction } from "./_generated/server";
import { getAuthUserId } from "@convex-dev/auth/server";
import { api, internal } from "./_generated/api";
import type { ActionCtx } from "./_generated/server";

// ==================================================================
// Actions de paiement (runtime Node) — seul endroit où la clé secrète
// est lue (env serveur, jamais exposée au client).
//   PAYMENT_SECRET_KEY  (ou STRIPE_SECRET_KEY)
//   PAYMENT_WEBHOOK_SECRET (ou STRIPE_WEBHOOK_SECRET)
// ==================================================================

function stripeSecret(): string {
  return process.env.PAYMENT_SECRET_KEY ?? process.env.STRIPE_SECRET_KEY ?? "";
}

function getStripe(): Stripe {
  return new Stripe(stripeSecret(), {
    apiVersion: "2025-10-29.clover" as Stripe.LatestApiVersion,
  });
}

/** Origine de retour validée côté serveur (uniquement http/https). */
function safeOrigin(origin?: string): string | null {
  try {
    if (origin) {
      const u = new URL(origin);
      if (u.protocol === "http:" || u.protocol === "https:") return u.origin;
    }
  } catch {
    /* origin invalide */
  }
  try {
    if (process.env.PAYMENT_RETURN_URL) {
      const u = new URL(process.env.PAYMENT_RETURN_URL);
      if (u.protocol === "http:" || u.protocol === "https:") return u.origin;
    }
  } catch {
    /* env invalide */
  }
  return null;
}

function sessionIdOf(session: Stripe.Checkout.Session): string | null {
  if (typeof session.payment_intent === "string") return session.payment_intent;
  if (session.payment_intent && "id" in session.payment_intent) return session.payment_intent.id;
  return session.id;
}

// ------------------------------------------------------------------
// 1. Création de la commande + session de paiement sécurisée
// ------------------------------------------------------------------
export const startCheckout = action({
  args: { productKey: v.string(), origin: v.optional(v.string()) },
  handler: async (
    ctx,
    { productKey, origin },
  ): Promise<{
    ok: boolean;
    error?: string;
    url?: string;
    orderCode?: string;
    amount?: number;
    currency?: string;
  }> => {
    if (!stripeSecret()) {
      return {
        ok: false as const,
        error: "Paiement non configuré (clé serveur PAYMENT_SECRET_KEY absente).",
      };
    }
    const base = safeOrigin(origin);
    if (!base) return { ok: false as const, error: "Origine de retour invalide." };

    // La commande (montant inclus) est créée côté serveur dans le catalogue.
    const order = await ctx.runMutation(api.orders.createPendingOrder, { productKey });

    try {
      const session = await getStripe().checkout.sessions.create({
        mode: "payment",
        line_items: [
          {
            quantity: 1,
            price_data: {
              currency: order.currency,
              unit_amount: order.amount, // montant serveur, jamais client
              product_data: {
                name: order.productName,
                description: "Beubeuland — accès premium (2 mois).",
              },
            },
          },
        ],
        success_url: `${base}/payment/success?order_id=${encodeURIComponent(order.orderCode)}`,
        cancel_url: `${base}/payment/failed?order_id=${encodeURIComponent(order.orderCode)}`,
        metadata: { orderCode: order.orderCode, productKey },
        client_reference_id: order.orderCode,
      });
      if (!session.url) {
        return { ok: false as const, error: "Stripe n'a pas renvoyé d'URL de paiement." };
      }
      await ctx.runMutation(internal.orders.attachSession, {
        orderId: order.orderId,
        sessionId: session.id,
      });
      return {
        ok: true as const,
        url: session.url,
        orderCode: order.orderCode,
        amount: order.amount,
        currency: order.currency,
      };
    } catch (err) {
      return {
        ok: false as const,
        error: err instanceof Error ? err.message : "Création du paiement impossible.",
      };
    }
  },
});

// ------------------------------------------------------------------
// 2. VÉRIFICATION SERVEUR après redirection (?order_id=...)
//    N'accorde rien par lui-même : relit la vérité Stripe + base.
// ------------------------------------------------------------------
export const confirmOrder = action({
  args: { orderCode: v.string() },
  handler: async (
    ctx,
    { orderCode },
  ): Promise<{ ok: boolean; status: string; error?: string }> => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return { ok: false as const, status: "unauthenticated" as const };

    const order = await ctx.runQuery(internal.orders.orderByCode, { orderCode });
    if (!order) return { ok: false as const, status: "not_found" as const };
    // Identité : seul le propriétaire de la commande peut la confirmer.
    if (String(order.userId) !== String(userId)) {
      return { ok: false as const, status: "forbidden" as const };
    }
    // Déjà réglée : idempotent.
    if (order.status === "paid" || order.status === "refunded") {
      return { ok: true as const, status: order.status as "paid" | "refunded" };
    }
    if (!stripeSecret() || !order.paymentReference) {
      return { ok: true as const, status: order.status as "pending" };
    }

    let session: Stripe.Checkout.Session;
    try {
      session = await getStripe().checkout.sessions.retrieve(order.paymentReference);
    } catch {
      return { ok: false as const, status: order.status as "pending", error: "session_introuvable" };
    }

    // Vérifications serveur : commande, montant, devise, statut réel.
    const metaCode = session.metadata?.orderCode ?? session.client_reference_id ?? null;
    if (metaCode && metaCode !== order.orderCode) {
      return { ok: false as const, status: order.status as "pending", error: "order_mismatch" };
    }
    if (session.payment_status === "paid") {
      const amount = session.amount_total ?? -1;
      const currency = session.currency ?? "";
      const res = await ctx.runMutation(internal.orders.settleOrder, {
        orderId: order._id,
        provider: "stripe",
        providerTransactionId: sessionIdOf(session) ?? session.id,
        amount,
        currency,
        email: session.customer_details?.email ?? session.customer_email ?? undefined,
      });
      if (!res.ok) {
        return { ok: false as const, status: order.status as "pending", error: res.error };
      }
      if (res.granted) {
        await ctx.runAction(internal.payments.sendReceipt, {
          email: session.customer_details?.email ?? session.customer_email ?? undefined,
          amountTotal: amount,
          currency,
          reference: session.id,
        });
      }
      return { ok: true as const, status: "paid" as const };
    }
    if (session.status === "expired") {
      await ctx.runMutation(internal.orders.settleOrderNotPaid, {
        orderId: order._id,
        status: "cancelled",
      });
      return { ok: true as const, status: "cancelled" as const };
    }
    return { ok: true as const, status: order.status as "pending" };
  },
});

// ------------------------------------------------------------------
// 3. WEBHOOK — source de vérité du paiement (signature vérifiée dans http.ts)
// ------------------------------------------------------------------
async function settleSessionPaid(
  ctx: ActionCtx,
  session: Stripe.Checkout.Session,
): Promise<{ ok: boolean; error?: string; status?: string; granted?: boolean }> {
  const orderCode = session.metadata?.orderCode ?? session.client_reference_id ?? null;
  if (!orderCode) return { ok: false as const, error: "no_order_code" };
  const order = await ctx.runQuery(internal.orders.orderByCode, { orderCode });
  if (!order) return { ok: false as const, error: "order_not_found" };
  if (session.payment_status !== "paid") {
    return { ok: false as const, error: "not_paid" };
  }
  const res = await ctx.runMutation(internal.orders.settleOrder, {
    orderId: order._id,
    provider: "stripe",
    providerTransactionId: sessionIdOf(session) ?? session.id,
    amount: session.amount_total ?? -1, // null → mismatch → aucun déblocage
    currency: session.currency ?? "",
    email: session.customer_details?.email ?? session.customer_email ?? undefined,
  });
  if (res.ok && res.granted) {
    await ctx.runAction(internal.payments.sendReceipt, {
      email: session.customer_details?.email ?? session.customer_email ?? undefined,
      amountTotal: session.amount_total ?? order.amount,
      currency: session.currency ?? order.currency,
      reference: session.id,
    });
  }
  return res;
}

export const handleOrderWebhook = internalAction({
  args: { eventId: v.string(), type: v.string(), object: v.any() },
  handler: async (
    ctx,
    { eventId, type, object },
  ): Promise<{ ok: boolean; duplicate?: boolean; result?: unknown }> => {
    // Idempotence : un webhook reçu deux fois n'est traité qu'une fois.
    const seen = await ctx.runQuery(internal.orders.hasEvent, { eventId });
    if (seen) return { ok: true as const, duplicate: true as const };

    let result: unknown = null;

    if (
      type === "checkout.session.completed" ||
      type === "checkout.session.async_payment_succeeded" ||
      type === "checkout.session.payment_succeeded"
    ) {
      result = await settleSessionPaid(ctx, object as Stripe.Checkout.Session);
    } else if (type === "checkout.session.async_payment_failed") {
      const session = object as Stripe.Checkout.Session;
      const orderCode = session.metadata?.orderCode ?? session.client_reference_id ?? null;
      if (orderCode) {
        const order = await ctx.runQuery(internal.orders.orderByCode, { orderCode });
        if (order) {
          result = await ctx.runMutation(internal.orders.settleOrderNotPaid, {
            orderId: order._id,
            status: "failed",
          });
        }
      }
    } else if (type === "checkout.session.expired") {
      const session = object as Stripe.Checkout.Session;
      const orderCode = session.metadata?.orderCode ?? session.client_reference_id ?? null;
      if (orderCode) {
        const order = await ctx.runQuery(internal.orders.orderByCode, { orderCode });
        if (order) {
          result = await ctx.runMutation(internal.orders.settleOrderNotPaid, {
            orderId: order._id,
            status: "cancelled",
          });
        }
      }
    } else if (type === "charge.refunded") {
      const charge = object as Stripe.Charge;
      const pi =
        typeof charge.payment_intent === "string"
          ? charge.payment_intent
          : charge.payment_intent && "id" in charge.payment_intent
            ? charge.payment_intent.id
            : null;
      const tx =
        (pi
          ? await ctx.runQuery(internal.orders.transactionByReference, {
              provider: "stripe",
              reference: pi,
            })
          : null) ??
        (charge.id
          ? await ctx.runQuery(internal.orders.transactionByReference, {
              provider: "stripe",
              reference: charge.id,
            })
          : null);
      if (tx) {
        const refundId =
          charge.refunds?.data?.[0]?.id ?? `refund_${charge.id ?? "unknown"}`;
        result = await ctx.runMutation(internal.orders.settleRefund, {
          orderId: tx.orderId,
          refundReference: refundId,
        });
      } else {
        result = { ok: false, error: "transaction_not_found" };
      }
    }
    // Tous les autres événements sont acquittés sans effet.

    await ctx.runMutation(internal.orders.recordEvent, { eventId, type });
    return { ok: true as const, result };
  },
});

// ------------------------------------------------------------------
// 4. Remboursement déclenché par l'admin (Stripe + base + révocation)
// ------------------------------------------------------------------
export const adminRefundOrder = action({
  args: { orderCode: v.string() },
  handler: async (
    ctx,
    { orderCode },
  ): Promise<{ ok: boolean; error?: string; refundId?: string }> => {
    await ctx.runQuery(internal.orders.assertAdmin, {});
    if (!stripeSecret()) {
      return { ok: false as const, error: "Paiement non configuré." };
    }
    const order = await ctx.runQuery(internal.orders.orderByCode, { orderCode });
    if (!order) return { ok: false as const, error: "Commande introuvable." };
    if (order.status !== "paid") {
      return { ok: false as const, error: `Statut « ${order.status} » non remboursable.` };
    }
    if (!order.paymentReference) {
      return { ok: false as const, error: "Aucune référence de paiement." };
    }
    try {
      const session = await getStripe().checkout.sessions.retrieve(order.paymentReference);
      const pi = sessionIdOf(session);
      if (!pi || pi === session.id) {
        return { ok: false as const, error: "Intent de paiement introuvable pour ce remboursement." };
      }
      const refund = await getStripe().refunds.create({
        payment_intent: pi,
        reason: "requested_by_customer",
      });
      if (refund.status === "failed") {
        return { ok: false as const, error: "Le prestataire a refusé le remboursement." };
      }
      await ctx.runMutation(internal.orders.settleRefund, {
        orderId: order._id,
        refundReference: refund.id,
      });
      return { ok: true as const, refundId: refund.id };
    } catch (err) {
      return {
        ok: false as const,
        error: err instanceof Error ? err.message : "Remboursement impossible.",
      };
    }
  },
});

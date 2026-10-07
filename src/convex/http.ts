import { httpRouter } from "convex/server";
import { httpAction } from "./_generated/server";
import { api, internal } from "./_generated/api";
import { auth } from "./auth";
import Stripe from "stripe";

const http = httpRouter();

auth.addHttpRoutes(http);

function getStripe(): Stripe {
  const secret = process.env.PAYMENT_SECRET_KEY ?? process.env.STRIPE_SECRET_KEY ?? "";
  return new Stripe(secret, {
    apiVersion: "2025-10-29.clover" as Stripe.LatestApiVersion,
  });
}

function jsonResponse(body: string, status: number): Response {
  return new Response(body, {
    status,
    headers: {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": "*",
    },
  });
}

/**
 * GET /verify_stripe_session?session_id=cs_live_...&amount=300
 * Public endpoint used by the standalone HTML platform: verifies a Stripe
 * Checkout Session (Payment Link) server-side and records the payment.
 * Returns { ok: true } only when the session is really paid and the amount
 * matches, so the client can safely unlock Premium.
 */
http.route({
  path: "/verify_stripe_session",
  method: "GET",
  handler: httpAction(async (ctx, request) => {
    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: {
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Methods": "GET, OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type",
        },
      });
    }
    if (request.method !== "GET") {
      return jsonResponse(JSON.stringify({ ok: false, error: "Méthode non autorisée" }), 405);
    }
    if (!process.env.STRIPE_SECRET_KEY) {
      return jsonResponse(JSON.stringify({ ok: false, error: "Stripe n'est pas configuré" }), 500);
    }

    const url = new URL(request.url);
    const sessionId = url.searchParams.get("session_id");
    const amountParam = url.searchParams.get("amount");
    const expectedAmount = amountParam !== null ? Number(amountParam) : undefined;
    if (!sessionId) {
      return jsonResponse(JSON.stringify({ ok: false, error: "session_id manquant" }), 400);
    }

    const result = await ctx.runAction(api.stripe.verifyCheckoutSession, {
      sessionId,
      expectedAmount:
        expectedAmount !== undefined && Number.isFinite(expectedAmount) && expectedAmount > 0
          ? expectedAmount
          : undefined,
    });

    return jsonResponse(JSON.stringify(result), result.ok ? 200 : 402);
  }),
});

/**
 * GET /api/payment/status?order_id=ord_xxx
 * Vérité BASE de données sur une commande (aucun déblocage depuis l'URL).
 * Sert la page /payment/success et les clients externes.
 */
http.route({
  path: "/api/payment/status",
  method: "GET",
  handler: httpAction(async (ctx, request) => {
    const url = new URL(request.url);
    const orderId = url.searchParams.get("order_id");
    if (!orderId) {
      return jsonResponse(JSON.stringify({ ok: false, error: "order_id manquant" }), 400);
    }
    const status = await ctx.runQuery(internal.orders.publicStatus, { orderCode: orderId });
    if (!status) {
      return jsonResponse(JSON.stringify({ ok: false, error: "Commande introuvable" }), 404);
    }
    return jsonResponse(JSON.stringify({ ok: true, ...status }), 200);
  }),
});

/**
 * POST /api/payment/webhook — route signée du nouveau système de paiement.
 * 1. vérifie la signature (PAYMENT_WEBHOOK_SECRET / STRIPE_WEBHOOK_SECRET),
 * 2. identifie la transaction, 3. vérifie commande/montant/devise,
 * 4. idempotence par event id, 5. met à jour, 6. crée la transaction,
 * 7. débloque l'avantage, 8. répond 200 au prestataire.
 * URL à déclarer : https://<deployment>.convex.site/api/payment/webhook
 */
http.route({
  path: "/api/payment/webhook",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const signature = request.headers.get("stripe-signature");
    const secret = process.env.PAYMENT_WEBHOOK_SECRET ?? process.env.STRIPE_WEBHOOK_SECRET;
    if (!signature || !secret) {
      return new Response("Missing signature or webhook secret", { status: 400 });
    }
    const payload = await request.text();
    let event: Stripe.Event;
    try {
      event = await getStripe().webhooks.constructEventAsync(payload, signature, secret);
    } catch (err) {
      return new Response(`Webhook signature verification failed: ${err}`, { status: 400 });
    }

    let result: unknown = null;
    try {
      result = await ctx.runAction(internal.checkout.handleOrderWebhook, {
        eventId: event.id,
        type: event.type,
        object: event.data.object,
      });
    } catch (err) {
      // On répond 500 pour que le prestataire renvoie l'événement.
      return new Response(
        JSON.stringify({ received: false, error: err instanceof Error ? err.message : "error" }),
        { status: 500, headers: { "Content-Type": "application/json" } },
      );
    }
    return new Response(JSON.stringify({ received: true, result }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }),
});

/**
 * POST /stripe_webhook — verify the signature then process the event.
 * Configure this URL in the Stripe Dashboard with STRIPE_WEBHOOK_SECRET.
 */
http.route({
  path: "/stripe_webhook",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const signature = request.headers.get("stripe-signature");
    if (!signature || !process.env.STRIPE_WEBHOOK_SECRET) {
      return new Response("Missing signature or webhook secret", { status: 400 });
    }
    const payload = await request.text();
    let event: Stripe.Event;
    try {
      event = await getStripe().webhooks.constructEventAsync(
        payload,
        signature,
        process.env.STRIPE_WEBHOOK_SECRET,
      );
    } catch (err) {
      return new Response(`Webhook signature verification failed: ${err}`, { status: 400 });
    }

    const intent = event.data.object as Stripe.PaymentIntent;
    const email = (intent.metadata?.email as string) || undefined;

    switch (event.type) {
      case "payment_intent.succeeded":
        await ctx.runAction(internal.stripe.handleWebhookEvent, {
          type: event.type,
          reference: intent.id,
          email,
        });
        break;
      case "payment_intent.payment_failed":
      case "payment_intent.canceled":
        await ctx.runAction(internal.stripe.handleWebhookEvent, {
          type: event.type,
          reference: intent.id,
          email,
        });
        break;
      case "charge.succeeded":
        if (intent.id && typeof intent.latest_charge === "string") {
          await ctx.runAction(internal.stripe.enrichPaymentCard, {
            reference: intent.id,
            chargeId: intent.latest_charge,
          });
        }
        break;
    }
    return new Response(JSON.stringify({ received: true }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }),
});

export default http;

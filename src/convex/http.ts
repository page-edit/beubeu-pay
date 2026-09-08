import { httpRouter } from "convex/server";
import { httpAction } from "./_generated/server";
import { internal } from "./_generated/api";
import { auth } from "./auth";
import Stripe from "stripe";

const http = httpRouter();

auth.addHttpRoutes(http);

function getStripe(): Stripe {
  return new Stripe(process.env.STRIPE_SECRET_KEY ?? "", {
    apiVersion: "2025-10-29.clover" as Stripe.LatestApiVersion,
  });
}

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

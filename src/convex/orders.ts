import { v } from "convex/values";
import { query, mutation, internalQuery, internalMutation } from "./_generated/server";
import type { MutationCtx } from "./_generated/server";
import { getAuthUserId } from "@convex-dev/auth/server";
import { requireAdmin } from "./guards";
import type { Id } from "./_generated/dataModel";

// ==================================================================
// Système de paiement — logique « runtime Convex » (queries/mutations).
// Les actions Stripe (node) vivent dans ./checkout.ts.
// ==================================================================

const DAY_MS = 24 * 3600 * 1000;

/** Catalogue local : la source de vérité des prix est SERVEUR. */
const CATALOG: Record<
  string,
  { name: string; description: string; price: number; currency: string; durationDays: number }
> = {
  premium_2m: {
    name: "Beubeuland Premium — 2 mois",
    description: "Accès complet 2 mois : toutes les vidéos, forum Premium, Telegram privé, contenu modèles.",
    price: 300, // 3,00 € en centimes
    currency: "eur",
    durationDays: 60,
  },
};

/** Retourne le produit actif, en le créant au premier usage (idempotent). */
async function ensureProduct(ctx: MutationCtx, key: string) {
  const existing = await ctx.db
    .query("products")
    .withIndex("by_key", (q) => q.eq("key", key))
    .first();
  if (existing) return existing;
  const def = CATALOG[key];
  if (!def) throw new Error("Offre inconnue");
  const id = await ctx.db.insert("products", {
    key,
    name: def.name,
    description: def.description,
    price: def.price,
    currency: def.currency,
    durationDays: def.durationDays,
    active: true,
    createdAt: Date.now(),
  });
  return (await ctx.db.get(id))!;
}

/**
 * Crée une commande PENDING unique côté serveur.
 * Le montant et la devise sont lus dans le catalogue serveur : un client
 * qui modifierait son montant n'a aucun effet.
 */
export const createPendingOrder = mutation({
  args: { productKey: v.string(), email: v.optional(v.string()) },
  handler: async (ctx, { productKey, email }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Connexion requise");
    const user = await ctx.db.get(userId);
    const product = await ensureProduct(ctx, productKey);
    if (!product.active) throw new Error("Offre indisponible");

    const now = Date.now();
    const orderCode = `ord_${now.toString(36)}${Math.random().toString(36).slice(2, 10)}`;
    const orderId = await ctx.db.insert("orders", {
      orderCode,
      userId,
      email: email ?? user?.email ?? undefined,
      productId: product._id,
      productKey: product.key,
      productName: product.name,
      amount: product.price,
      currency: product.currency,
      status: "pending",
      paymentProvider: "stripe",
      createdAt: now,
      updatedAt: now,
    });
    return {
      orderId,
      orderCode,
      amount: product.price,
      currency: product.currency,
      productName: product.name,
    };
  },
});

/** Attache la session de paiement Stripe à la commande. */
export const attachSession = internalMutation({
  args: { orderId: v.id("orders"), sessionId: v.string() },
  handler: async (ctx, { orderId, sessionId }) => {
    const order = await ctx.db.get(orderId);
    if (!order) throw new Error("Commande introuvable");
    await ctx.db.patch(orderId, { paymentReference: sessionId, updatedAt: Date.now() });
    return orderId;
  },
});

/** Lecture d'une commande par son code (usage interne). */
export const orderByCode = internalQuery({
  args: { orderCode: v.string() },
  handler: async (ctx, { orderCode }) => {
    return await ctx.db
      .query("orders")
      .withIndex("by_code", (q) => q.eq("orderCode", orderCode))
      .first();
  },
});

/**
 * Règle une commande comme PAYÉE — idempotent.
 * Vérifie montant + devise + transaction déjà traitée, enregistre la
 * transaction, débloque l'avantage UNE seule fois.
 */
export const settleOrder = internalMutation({
  args: {
    orderId: v.id("orders"),
    provider: v.string(),
    providerTransactionId: v.string(),
    amount: v.number(),
    currency: v.string(),
    email: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const order = await ctx.db.get(args.orderId);
    if (!order) return { ok: false as const, error: "order_not_found" };
    // Vérifications serveur : montant et devise doivent correspondre à la commande.
    if (order.amount !== args.amount) {
      return { ok: false as const, error: "amount_mismatch", expected: order.amount, got: args.amount };
    }
    if (order.currency !== args.currency) {
      return { ok: false as const, error: "currency_mismatch", expected: order.currency, got: args.currency };
    }
    if (order.status === "refunded") {
      return { ok: true as const, status: "refunded" as const, already: true, granted: false };
    }
    if (order.status === "paid") {
      return { ok: true as const, status: "paid" as const, already: true, granted: false };
    }

    const now = Date.now();

    // Transaction idempotente par référence prestataire (double webhook safe).
    let tx = await ctx.db
      .query("transactions")
      .withIndex("by_provider_reference", (q) =>
        q.eq("provider", args.provider).eq("providerTransactionId", args.providerTransactionId),
      )
      .first();
    if (!tx) {
      const txId = await ctx.db.insert("transactions", {
        orderId: order._id,
        userId: order.userId,
        provider: args.provider,
        providerTransactionId: args.providerTransactionId,
        amount: order.amount,
        currency: order.currency,
        status: "succeeded",
        createdAt: now,
        updatedAt: now,
      });
      tx = (await ctx.db.get(txId))!;
    }

    await ctx.db.patch(order._id, {
      status: "paid",
      paidAt: order.paidAt ?? now,
      updatedAt: now,
      email: order.email ?? args.email ?? undefined,
    });

    // Avantage : un seul par commande (idempotent via l'index by_order).
    let entitlement = await ctx.db
      .query("userEntitlements")
      .withIndex("by_order", (q) => q.eq("orderId", order._id))
      .first();
    let granted = false;
    if (!entitlement) {
      const product = await ctx.db.get(order.productId);
      const durationDays = product?.durationDays ?? 60;
      const expiresAt = now + durationDays * DAY_MS;
      const entId = await ctx.db.insert("userEntitlements", {
        userId: order.userId,
        productId: order.productId,
        orderId: order._id,
        status: "active",
        grantedAt: now,
        expiresAt,
      });
      entitlement = (await ctx.db.get(entId))!;
      granted = true;
      // Avantage concret : Premium prolongé sur le compte (empilement correct).
      const user = await ctx.db.get(order.userId);
      if (user) {
        const base = user.premiumUntil && user.premiumUntil > now ? user.premiumUntil : now;
        await ctx.db.patch(user._id, { premiumUntil: base + durationDays * DAY_MS });
      }
    }

    return {
      ok: true as const,
      status: "paid" as const,
      already: false,
      granted,
      entitlementId: entitlement._id,
    };
  },
});

/** Marque une commande non payée (échec / annulation / expiration). */
export const settleOrderNotPaid = internalMutation({
  args: {
    orderId: v.id("orders"),
    status: v.union(v.literal("failed"), v.literal("cancelled")),
  },
  handler: async (ctx, { orderId, status }) => {
    const order = await ctx.db.get(orderId);
    if (!order) return { ok: false as const };
    // Ne jamais régresser une commande déjà payée ou remboursée.
    if (order.status !== "pending") return { ok: true as const, status: order.status, unchanged: true };
    await ctx.db.patch(orderId, { status, updatedAt: Date.now() });
    return { ok: true as const, status };
  },
});

/**
 * Applique un remboursement : transaction → refunded, commande → refunded,
 * avantage révoqué, premium recalculé.
 */
export const settleRefund = internalMutation({
  args: {
    orderId: v.id("orders"),
    refundReference: v.string(),
  },
  handler: async (ctx, { orderId, refundReference }) => {
    const order = await ctx.db.get(orderId);
    if (!order) return { ok: false as const, error: "order_not_found" };
    if (order.status === "refunded") return { ok: true as const, already: true };

    const now = Date.now();
    const txs = await ctx.db
      .query("transactions")
      .withIndex("by_order", (q) => q.eq("orderId", orderId))
      .collect();
    for (const tx of txs) {
      if (tx.status === "refunded") continue;
      await ctx.db.patch(tx._id, {
        status: "refunded",
        refundReference,
        refundedAt: now,
        updatedAt: now,
      });
    }

    await ctx.db.patch(orderId, { status: "refunded", refundedAt: now, updatedAt: now });

    // Révocation de l'avantage associé.
    const entitlement = await ctx.db
      .query("userEntitlements")
      .withIndex("by_order", (q) => q.eq("orderId", orderId))
      .first();
    if (entitlement && entitlement.status === "active") {
      await ctx.db.patch(entitlement._id, { status: "revoked", revokedAt: now });
      const product = await ctx.db.get(order.productId);
      const durationDays = product?.durationDays ?? 60;
      const user = await ctx.db.get(order.userId);
      if (user?.premiumUntil && user.premiumUntil > now) {
        await ctx.db.patch(user._id, {
          premiumUntil: Math.max(now, user.premiumUntil - durationDays * DAY_MS),
        });
      }
    }
    return { ok: true as const };
  },
});

/** Transaction par référence prestataire (remboursements). */
export const transactionByReference = internalQuery({
  args: { provider: v.string(), reference: v.string() },
  handler: async (ctx, { provider, reference }) => {
    return await ctx.db
      .query("transactions")
      .withIndex("by_provider_reference", (q) =>
        q.eq("provider", provider).eq("providerTransactionId", reference),
      )
      .first();
  },
});

// ------------------------------------------------------------------
// Idempotence des webhooks (dédoublonnage par event id)
// ------------------------------------------------------------------
export const hasEvent = internalQuery({
  args: { eventId: v.string() },
  handler: async (ctx, { eventId }) => {
    const row = await ctx.db
      .query("paymentEvents")
      .withIndex("by_event_id", (q) => q.eq("eventId", eventId))
      .first();
    return row !== null;
  },
});

export const recordEvent = internalMutation({
  args: { eventId: v.string(), type: v.string() },
  handler: async (ctx, { eventId, type }) => {
    const row = await ctx.db
      .query("paymentEvents")
      .withIndex("by_event_id", (q) => q.eq("eventId", eventId))
      .first();
    if (row) return false;
    await ctx.db.insert("paymentEvents", { eventId, type, processedAt: Date.now() });
    return true;
  },
});

// ------------------------------------------------------------------
// Statut côté plateforme (jamais de déblocage côté client)
// ------------------------------------------------------------------

/** Statut PUBLIC minimal pour GET /api/payment/status?order_id= (aucune donnée utilisateur). */
export const publicStatus = internalQuery({
  args: { orderCode: v.string() },
  handler: async (ctx, { orderCode }) => {
    const order = await ctx.db
      .query("orders")
      .withIndex("by_code", (q) => q.eq("orderCode", orderCode))
      .first();
    if (!order) return null;
    return {
      orderId: order.orderCode,
      status: order.status,
      amount: order.amount,
      currency: order.currency,
      productName: order.productName,
      createdAt: order.createdAt,
      paidAt: order.paidAt ?? null,
      refundedAt: order.refundedAt ?? null,
    };
  },
});

/** Statut complet pour l'utilisateur propriétaire de la commande (vérifie l'identité). */
export const myOrderStatus = query({
  args: { orderCode: v.string() },
  handler: async (ctx, { orderCode }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return { authenticated: false as const, status: "unauthenticated" as const };
    const order = await ctx.db
      .query("orders")
      .withIndex("by_code", (q) => q.eq("orderCode", orderCode))
      .first();
    if (!order) return { authenticated: true as const, status: "not_found" as const };
    if (order.userId !== userId) {
      // L'identité de l'utilisateur doit correspondre à la commande.
      return { authenticated: true as const, status: "forbidden" as const };
    }
    const entitlement = await ctx.db
      .query("userEntitlements")
      .withIndex("by_order", (q) => q.eq("orderId", order._id))
      .first();
    return {
      authenticated: true as const,
      status: order.status,
      orderCode: order.orderCode,
      amount: order.amount,
      currency: order.currency,
      productName: order.productName,
      createdAt: order.createdAt,
      paidAt: order.paidAt ?? null,
      entitlement: entitlement
        ? { status: entitlement.status, grantedAt: entitlement.grantedAt, expiresAt: entitlement.expiresAt }
        : null,
    };
  },
});

/** Avantage actif de l'utilisateur connecté. */
export const myEntitlement = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;
    const now = Date.now();
    const rows = await ctx.db
      .query("userEntitlements")
      .withIndex("by_user_status", (q) => q.eq("userId", userId).eq("status", "active"))
      .collect();
    const active = rows.filter((r) => r.expiresAt > now);
    if (active.length === 0) return null;
    const latest = active.reduce((a, b) => (b.expiresAt > a.expiresAt ? b : a));
    const product = await ctx.db.get(latest.productId);
    return {
      status: latest.status,
      grantedAt: latest.grantedAt,
      expiresAt: latest.expiresAt,
      productName: product?.name ?? "Premium",
    };
  },
});

// ------------------------------------------------------------------
// Administration (filtres, stats, historique)
// ------------------------------------------------------------------
export const assertAdmin = internalQuery({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    return true;
  },
});

export const adminPaymentStats = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const now = Date.now();
    const orders = await ctx.db.query("orders").withIndex("by_created").order("desc").collect();
    const txs = await ctx.db.query("transactions").withIndex("by_created").order("desc").collect();
    const ents = await ctx.db.query("userEntitlements").collect();

    const count = (status: string) => orders.filter((o) => o.status === status).length;
    const revenueCents = orders.filter((o) => o.status === "paid").reduce((s, o) => s + o.amount, 0);
    const refundedCents = orders.filter((o) => o.status === "refunded").reduce((s, o) => s + o.amount, 0);
    const entitledUsers = new Set(
      ents.filter((e) => e.status === "active" && e.expiresAt > now).map((e) => String(e.userId)),
    );

    return {
      ordersTotal: orders.length,
      pending: count("pending"),
      paid: count("paid"),
      failed: count("failed"),
      cancelled: count("cancelled"),
      refunded: count("refunded"),
      revenueCents,
      refundedCents,
      netRevenueCents: revenueCents - 0, // encaissé (frais prestataire exclus)
      transactionsCount: txs.length,
      activeEntitlements: ents.filter((e) => e.status === "active" && e.expiresAt > now).length,
      revokedEntitlements: ents.filter((e) => e.status === "revoked").length,
      entitledUsers: entitledUsers.size,
    };
  },
});

export const adminListOrders = query({
  args: {
    status: v.optional(v.string()),
    productKey: v.optional(v.string()),
    userId: v.optional(v.string()),
    from: v.optional(v.number()),
    to: v.optional(v.number()),
    minAmount: v.optional(v.number()),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    let orders = await ctx.db.query("orders").withIndex("by_created").order("desc").collect();
    if (args.status) orders = orders.filter((o) => o.status === args.status);
    if (args.productKey) orders = orders.filter((o) => o.productKey === args.productKey);
    if (args.userId) orders = orders.filter((o) => String(o.userId) === args.userId);
    if (args.from !== undefined) orders = orders.filter((o) => o.createdAt >= args.from!);
    if (args.to !== undefined) orders = orders.filter((o) => o.createdAt <= args.to!);
    if (args.minAmount !== undefined) orders = orders.filter((o) => o.amount >= args.minAmount!);
    return orders.slice(0, args.limit ?? 200).map((o) => ({
      _id: o._id,
      orderCode: o.orderCode,
      userId: String(o.userId),
      email: o.email ?? null,
      productKey: o.productKey,
      productName: o.productName,
      amount: o.amount,
      currency: o.currency,
      status: o.status,
      paymentReference: o.paymentReference ?? null,
      createdAt: o.createdAt,
      paidAt: o.paidAt ?? null,
      refundedAt: o.refundedAt ?? null,
    }));
  },
});

export const adminListTransactions = query({
  args: { limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    const txs = await ctx.db.query("transactions").withIndex("by_created").order("desc").collect();
    const out = [];
    for (const t of txs.slice(0, args.limit ?? 200)) {
      const order = await ctx.db.get(t.orderId);
      out.push({
        _id: t._id,
        orderCode: order?.orderCode ?? String(t.orderId),
        userId: String(t.userId),
        provider: t.provider,
        providerTransactionId: t.providerTransactionId,
        amount: t.amount,
        currency: t.currency,
        status: t.status,
        refundReference: t.refundReference ?? null,
        createdAt: t.createdAt,
        refundedAt: t.refundedAt ?? null,
      });
    }
    return out;
  },
});

export const adminListEntitlements = query({
  args: { limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    const now = Date.now();
    const ents = await ctx.db.query("userEntitlements").collect();
    const out = [];
    for (const e of ents) {
      const user = await ctx.db.get(e.userId);
      const order = await ctx.db.get(e.orderId);
      out.push({
        _id: e._id,
        userId: String(e.userId),
        userName: user?.name ?? (user?.isAnonymous ? "Session anonyme" : user?.email ?? "—"),
        orderCode: order?.orderCode ?? "—",
        status: e.status === "active" && e.expiresAt <= now ? "expired" : e.status,
        grantedAt: e.grantedAt,
        expiresAt: e.expiresAt,
        revokedAt: e.revokedAt ?? null,
      });
    }
    return out.sort((a, b) => b.grantedAt - a.grantedAt).slice(0, args.limit ?? 200);
  },
});

/** Produits du catalogue (admin). */
export const adminListProducts = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    return await ctx.db.query("products").collect();
  },
});

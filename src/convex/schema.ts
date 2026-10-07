import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";
import { authTables } from "@convex-dev/auth/server";

export default defineSchema({
  ...authTables,

  users: defineTable({
    name: v.optional(v.string()),
    image: v.optional(v.string()),
    email: v.optional(v.string()),
    emailVerificationTime: v.optional(v.number()),
    isAnonymous: v.optional(v.boolean()),
    role: v.optional(v.string()), // "admin" | "user"
    premiumUntil: v.optional(v.number()),
  }),

  videos: defineTable({
    title: v.string(),
    storageId: v.optional(v.id("_storage")),
    thumbStorageId: v.optional(v.id("_storage")),
    mimeType: v.optional(v.string()),
    size: v.optional(v.number()),
    durationSec: v.optional(v.number()),
    city: v.optional(v.string()),
    authorName: v.optional(v.string()),
    sound: v.optional(v.string()),
    status: v.optional(v.string()), // "pending" | "published" | "removed"
    createdAt: v.number(),
  }).index("by_status_created", ["status", "createdAt"]),

  payments: defineTable({
    provider: v.string(), // "stripe" | "demo"
    reference: v.string(), // payment intent id / demo id
    sessionId: v.optional(v.id("authSessions")),
    userId: v.optional(v.id("users")),
    email: v.optional(v.string()),
    amountTotal: v.number(), // cents
    currency: v.string(),
    status: v.string(), // "succeeded" | "failed" | "canceled"
    cardBrand: v.optional(v.string()),
    cardLast4: v.optional(v.string()),
    createdAt: v.number(),
  })
    .index("by_reference", ["reference"])
    .index("by_created", ["createdAt"]),

  // ----------------------------------------------------------------
  // Système de paiement — catalogue, commandes, avantages, transactions
  // ----------------------------------------------------------------
  products: defineTable({
    key: v.string(), // slug unique, ex. "premium_2m"
    name: v.string(),
    description: v.optional(v.string()),
    price: v.number(), // prix en centimes, figé côté serveur
    currency: v.string(), // "eur"
    durationDays: v.optional(v.number()), // durée de l'avantage accordé
    active: v.boolean(),
    createdAt: v.number(),
  }).index("by_key", ["key"]),

  orders: defineTable({
    orderCode: v.string(), // identifiant de commande unique ("ord_...")
    userId: v.id("users"),
    email: v.optional(v.string()),
    productId: v.id("products"),
    productKey: v.string(),
    productName: v.string(),
    amount: v.number(), // centimes — lu côté serveur, jamais du client
    currency: v.string(),
    status: v.string(), // "pending" | "paid" | "failed" | "cancelled" | "refunded"
    paymentProvider: v.string(), // "stripe"
    paymentReference: v.optional(v.string()), // Checkout Session id
    createdAt: v.number(),
    updatedAt: v.number(),
    paidAt: v.optional(v.number()),
    refundedAt: v.optional(v.number()),
  })
    .index("by_code", ["orderCode"])
    .index("by_status_created", ["status", "createdAt"])
    .index("by_user_created", ["userId", "createdAt"])
    .index("by_reference", ["paymentReference"])
    .index("by_created", ["createdAt"]),

  userEntitlements: defineTable({
    userId: v.id("users"),
    productId: v.id("products"),
    orderId: v.id("orders"),
    status: v.string(), // "active" | "expired" | "revoked"
    grantedAt: v.number(),
    expiresAt: v.number(),
    revokedAt: v.optional(v.number()),
  })
    .index("by_user_status", ["userId", "status"])
    .index("by_order", ["orderId"]),

  transactions: defineTable({
    orderId: v.id("orders"),
    userId: v.id("users"),
    provider: v.string(), // "stripe"
    providerTransactionId: v.string(), // id transaction prestataire (unique)
    amount: v.number(),
    currency: v.string(),
    status: v.string(), // "succeeded" | "failed" | "refunded"
    refundReference: v.optional(v.string()),
    refundedAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_provider_reference", ["provider", "providerTransactionId"])
    .index("by_order", ["orderId"])
    .index("by_created", ["createdAt"]),

  // Journal d'arrivée des webhooks : garantit l'idempotence par event id.
  paymentEvents: defineTable({
    eventId: v.string(),
    type: v.string(),
    processedAt: v.number(),
  }).index("by_event_id", ["eventId"]),

  forumPosts: defineTable({
    city: v.string(),
    authorName: v.string(),
    body: v.string(),
    createdAt: v.number(),
  }).index("by_city_created", ["city", "createdAt"]),

  settings: defineTable({
    key: v.string(),
    value: v.any(),
  }).index("by_key", ["key"]),
});

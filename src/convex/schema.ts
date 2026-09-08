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

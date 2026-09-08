import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { getAuthUserId } from "@convex-dev/auth/server";
import { requireAdmin, requirePremium } from "./guards";

/** Public: list published videos (newest first). */
export const listPublished = query({
  args: {},
  handler: async (ctx) => {
    return await ctx.db
      .query("videos")
      .withIndex("by_status_created", (q) => q.eq("status", "published"))
      .order("desc")
      .collect();
  },
});

/** Premium: URL for a stored video/thumbnail file. */
export const getVideoUrl = query({
  args: { storageId: v.id("_storage") },
  handler: async (ctx, { storageId }) => {
    await requirePremium(ctx);
    return await ctx.storage.getUrl(storageId);
  },
});

/** Public: check whether the current user has active premium access. */
export const isPremium = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return false;
    const user = await ctx.db.get(userId);
    return !!user?.premiumUntil && user.premiumUntil > Date.now();
  },
});

/** Public: signed-in user's display name. */
export const me = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;
    const user = await ctx.db.get(userId);
    if (!user) return null;
    return { name: user.name ?? null, email: user.email ?? null, isAnonymous: !!user.isAnonymous };
  },
});

/** Authenticated admin: create a storage upload URL. */
export const generateUploadUrl = mutation({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    return await ctx.storage.generateUploadUrl();
  },
});

/** Authenticated admin: register an uploaded video (goes to moderation). */
export const upload = mutation({
  args: {
    title: v.string(),
    storageId: v.id("_storage"),
    thumbStorageId: v.optional(v.id("_storage")),
    mimeType: v.optional(v.string()),
    size: v.optional(v.number()),
    durationSec: v.optional(v.number()),
    city: v.optional(v.string()),
  },
  handler: async (ctx, video) => {
    await requireAdmin(ctx);
    return await ctx.db.insert("videos", {
      ...video,
      status: "pending",
      createdAt: Date.now(),
    });
  },
});

/** Admin: list all videos regardless of status. */
export const listAll = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    return await ctx.db.query("videos").withIndex("by_status_created").order("desc").collect();
  },
});

/** Admin: publish / remove a video. */
export const setStatus = mutation({
  args: { id: v.id("videos"), status: v.string() },
  handler: async (ctx, { id, status }) => {
    await requireAdmin(ctx);
    await ctx.db.patch(id, { status });
  },
});

/** Admin: permanently delete a video. */
export const remove = mutation({
  args: { id: v.id("videos") },
  handler: async (ctx, { id }) => {
    await requireAdmin(ctx);
    const video = await ctx.db.get(id);
    if (video?.storageId) await ctx.storage.delete(video.storageId);
    if (video?.thumbStorageId) await ctx.storage.delete(video.thumbStorageId);
    await ctx.db.delete(id);
  },
});

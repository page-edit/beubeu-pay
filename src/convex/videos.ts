import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { getAuthUserId } from "@convex-dev/auth/server";
import { requireAdmin, getCurrentUserDoc } from "./guards";

/** Number of newest videos watchable (and audible) without Premium — like the original app. */
export const FREE_LIMIT = 2;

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

/**
 * Batch media URLs for the feed, TikTok-style:
 * - the 2 newest videos are free for everyone (video + thumbnail),
 * - the rest require Premium (video locked — the UI blurs/locks it client-side),
 * - Premium members get everything.
 */
export const getMediaUrls = query({
  args: {},
  handler: async (ctx) => {
    const videos = await ctx.db
      .query("videos")
      .withIndex("by_status_created", (q) => q.eq("status", "published"))
      .order("desc")
      .take(50);

    const user = await getCurrentUserDoc(ctx);
    const premium = !!user?.premiumUntil && user.premiumUntil > Date.now();
    // Admins preview everything, like in the original admin panel.
    let isAdmin = false;
    if (user) {
      const rows = await ctx.db
        .query("settings")
        .withIndex("by_key", (q) => q.eq("key", `admin:${user._id}`))
        .collect();
      isAdmin = rows.length > 0;
    }

    const map: Record<string, { videoUrl?: string; thumbUrl?: string }> = {};
    for (let i = 0; i < videos.length; i++) {
      const video = videos[i];
      const freeTier = i < FREE_LIMIT;
      const entry: { videoUrl?: string; thumbUrl?: string } = {};
      if (video.thumbStorageId) {
        entry.thumbUrl = (await ctx.storage.getUrl(video.thumbStorageId)) ?? undefined;
      }
      if (premium || isAdmin || freeTier) {
        if (video.storageId) {
          entry.videoUrl = (await ctx.storage.getUrl(video.storageId)) ?? undefined;
        }
      }
      map[video._id] = entry;
    }
    return map;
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

/** Authenticated admin: register an uploaded video (published immediately, like the original app). */
export const upload = mutation({
  args: {
    title: v.string(),
    storageId: v.id("_storage"),
    thumbStorageId: v.optional(v.id("_storage")),
    mimeType: v.optional(v.string()),
    size: v.optional(v.number()),
    durationSec: v.optional(v.number()),
    city: v.optional(v.string()),
    authorName: v.optional(v.string()),
    sound: v.optional(v.string()),
  },
  handler: async (ctx, video) => {
    await requireAdmin(ctx);
    return await ctx.db.insert("videos", {
      ...video,
      status: "published",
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

/**
 * Public (any signed-in visitor): rename a video's title.
 * Applies to every visitor — titles are shared platform-wide, like the original app.
 */
export const renameVideo = mutation({
  args: { id: v.id("videos"), title: v.string() },
  handler: async (ctx, { id, title }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Connecte-toi d'abord.");
    const clean = title.trim().slice(0, 120);
    if (!clean) throw new Error("Le titre ne peut pas être vide.");
    await ctx.db.patch(id, { title: clean });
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

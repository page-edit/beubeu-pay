import { v } from "convex/values";
import { mutation, query, internalMutation } from "./_generated/server";
import { getAuthUserId } from "@convex-dev/auth/server";
import { requireAdmin } from "./guards";

const ADMIN_CODE = "sil55201";

/** Check whether the signed-in user has unlocked admin mode this session. */
export const isAdmin = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return false;
    const rows = await ctx.db
      .query("settings")
      .withIndex("by_key", (q) => q.eq("key", `admin:${userId}`))
      .collect();
    return rows.length > 0;
  },
});

/**
 * Verify the developer code and remember this user as admin.
 * Persisted server-side (settings table) so the admin panel reopens after a
 * page reload — same behaviour as the original app's localStorage flag.
 */
export const verifyAdminCode = mutation({
  args: { code: v.string() },
  handler: async (ctx, { code }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Connexion requise");
    if (code.trim() !== ADMIN_CODE) {
      throw new Error("Code incorrect");
    }
    // Idempotent: don't duplicate the setting if admin mode is already active.
    const existing = await ctx.db
      .query("settings")
      .withIndex("by_key", (q) => q.eq("key", `admin:${userId}`))
      .collect();
    if (existing.length === 0) {
      await ctx.db.insert("settings", { key: `admin:${userId}`, value: true });
    }
    return true;
  },
});

/** Quit admin mode (original "Quitter" button in the admin panel). */
export const exitAdmin = mutation({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return;
    const rows = await ctx.db
      .query("settings")
      .withIndex("by_key", (q) => q.eq("key", `admin:${userId}`))
      .collect();
    for (const row of rows) {
      await ctx.db.delete(row._id);
    }
  },
});

/** Admin: platform stats for the dashboard cards. */
export const stats = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;
    const rows = await ctx.db
      .query("settings")
      .withIndex("by_key", (q) => q.eq("key", `admin:${userId}`))
      .collect();
    if (rows.length === 0) return null;

    const videos = await ctx.db.query("videos").collect();
    const payments = await ctx.db.query("payments").collect();
    const succeeded = payments.filter((p) => p.status === "succeeded");
    const users = await ctx.db.query("users").collect();
    const premiumUsers = users.filter(
      (u) => !!u.premiumUntil && u.premiumUntil > Date.now(),
    );
    return {
      videos: videos.length,
      pendingVideos: videos.filter((v) => v.status === "pending").length,
      publishedVideos: videos.filter((v) => v.status === "published").length,
      localUsers: users.length,
      premiumUsers: premiumUsers.length,
      paymentsCount: succeeded.length,
      revenueCents: succeeded.reduce((sum, p) => sum + p.amountTotal, 0),
      warnings: 0,
    };
  },
});

/** Admin: all payments, newest first. */
export const listPayments = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;
    const rows = await ctx.db
      .query("settings")
      .withIndex("by_key", (q) => q.eq("key", `admin:${userId}`))
      .collect();
    if (rows.length === 0) return null;
    return await ctx.db.query("payments").withIndex("by_created").order("desc").collect();
  },
});

/** Admin: latest forum messages across all cities. */
export const listForumPosts = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const posts = await ctx.db.query("forumPosts").collect();
    return posts.sort((a, b) => b.createdAt - a.createdAt).slice(0, 100);
  },
});

/** Admin: user list (no sensitive data). */
export const listUsers = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const users = await ctx.db.query("users").collect();
    return users.map((u) => ({
      _id: u._id,
      name: u.name ?? null,
      email: u.email ?? null,
      isAnonymous: !!u.isAnonymous,
      premium: !!u.premiumUntil && u.premiumUntil > Date.now(),
    }));
  },
});

/** Internal: delete a forum post (used by moderation from the app page). */
export const deleteForumPostInternal = internalMutation({
  args: { id: v.id("forumPosts") },
  handler: async (ctx, { id }) => {
    await ctx.db.delete(id);
  },
});

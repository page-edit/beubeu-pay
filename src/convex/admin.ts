import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { getAuthUserId } from "@convex-dev/auth/server";

const ADMIN_CODE = "BEUBEU-2026";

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

/** Verify the developer code and remember the session as admin. */
export const verifyAdminCode = mutation({
  args: { code: v.string() },
  handler: async (ctx, { code }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Connexion requise");
    if (code.trim().toUpperCase() !== ADMIN_CODE) {
      throw new Error("Code incorrect");
    }
    await ctx.db.insert("settings", { key: `admin:${userId}`, value: true });
    return true;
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

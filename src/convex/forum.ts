import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { getAuthUserId } from "@convex-dev/auth/server";

/** Premium: list posts for a city, newest first. */
export const listByCity = query({
  args: { city: v.string() },
  handler: async (ctx, { city }) => {
    return await ctx.db
      .query("forumPosts")
      .withIndex("by_city_created", (q) => q.eq("city", city))
      .order("desc")
      .take(100);
  },
});

/** Premium: post a message in a city thread. */
export const post = mutation({
  args: { city: v.string(), body: v.string() },
  handler: async (ctx, { city, body }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Connexion requise");
    const user = await ctx.db.get(userId);
    if (!user?.premiumUntil || user.premiumUntil < Date.now()) {
      throw new Error("Premium requis");
    }
    const trimmed = body.trim();
    if (!trimmed) throw new Error("Message vide");
    if (trimmed.length > 500) throw new Error("Message trop long (500 max)");
    await ctx.db.insert("forumPosts", {
      city,
      authorName: user.name ?? user.email ?? "Membre",
      body: trimmed,
      createdAt: Date.now(),
    });
  },
});

import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { requirePremium, requireAdmin } from "./guards";

/** Premium: list posts for a city, newest first. */
export const listByCity = query({
  args: { city: v.string() },
  handler: async (ctx, { city }) => {
    await requirePremium(ctx);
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
    const user = await requirePremium(ctx);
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

/** Admin: delete a forum message (modération). */
export const removePost = mutation({
  args: { id: v.id("forumPosts") },
  handler: async (ctx, { id }) => {
    await requireAdmin(ctx);
    await ctx.db.delete(id);
  },
});

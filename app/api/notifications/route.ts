import { NextResponse } from "next/server";
import { Types } from "mongoose";
import { requireUser } from "@/lib/authz";
import { withApi } from "@/lib/api-helpers";
import { Notification } from "@/lib/models";

/** The signed-in user's in-app notifications (any portal). */
export const GET = withApi(async () => {
  const { session } = await requireUser();
  const userId = new Types.ObjectId(session.id);
  const [items, unread] = await Promise.all([
    Notification.find({ userId }).sort({ createdAt: -1 }).limit(30).lean(),
    Notification.countDocuments({ userId, readAt: null }),
  ]);
  return NextResponse.json({
    unread,
    items: items.map((n) => ({
      id: n._id.toString(),
      text: n.text,
      href: n.href,
      read: !!n.readAt,
      createdAt: n.createdAt,
    })),
  });
});

/** Mark all of my notifications read (called when the bell is opened). */
export const POST = withApi(async () => {
  const { session } = await requireUser();
  await Notification.updateMany(
    { userId: new Types.ObjectId(session.id), readAt: null },
    { $set: { readAt: new Date() } }
  );
  return NextResponse.json({ ok: true });
});

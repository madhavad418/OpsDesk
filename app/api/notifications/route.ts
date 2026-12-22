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

/** Mark my notifications read: all of them, or one with {"id": "..."}. */
export const POST = withApi(async (req: Request) => {
  const { session } = await requireUser();
  const body = (await req.json().catch(() => ({}))) as { id?: unknown };
  const id = typeof body.id === "string" && Types.ObjectId.isValid(body.id) ? new Types.ObjectId(body.id) : null;
  await Notification.updateMany(
    { userId: new Types.ObjectId(session.id), readAt: null, ...(id ? { _id: id } : {}) },
    { $set: { readAt: new Date() } }
  );
  return NextResponse.json({ ok: true });
});

/** Remove my notifications: all of them, or one with ?id=... */
export const DELETE = withApi(async (req: Request) => {
  const { session } = await requireUser();
  const raw = new URL(req.url).searchParams.get("id");
  const id = raw && Types.ObjectId.isValid(raw) ? new Types.ObjectId(raw) : null;
  if (raw && !id) return NextResponse.json({ error: "Unknown notification" }, { status: 400 });
  const r = await Notification.deleteMany({ userId: new Types.ObjectId(session.id), ...(id ? { _id: id } : {}) });
  return NextResponse.json({ ok: true, removed: r.deletedCount });
});

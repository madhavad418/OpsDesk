import { NextResponse } from "next/server";
import { requireProjectAccess } from "@/lib/authz";
import { withApi } from "@/lib/api-helpers";
import { projectClients } from "@/lib/client-share";

/** The project's client logins — the "Share with" choices. Sharing is
 *  senior-only, so listing who can receive is too. */
export const GET = withApi(
  async (_req: Request, ctx: { params: Promise<{ slug: string }> }) => {
    const { slug } = await ctx.params;
    const { project } = await requireProjectAccess(slug, "manage:documents");
    return NextResponse.json({ clients: await projectClients(project._id) });
  }
);

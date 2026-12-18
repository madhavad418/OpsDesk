import { NextResponse } from "next/server";
import { getOwnEmployees } from "@/lib/authz";
import { withApi, jsonError } from "@/lib/api-helpers";
import { KbArticle } from "@/lib/models";

/** Published knowledge-base articles for the driver's project(s). */
export const GET = withApi(async () => {
  const { employees } = await getOwnEmployees();
  if (!employees.length) return jsonError(403, "No employee record linked to your account");
  const articles = await KbArticle.find({
    projectId: { $in: employees.map((e) => e.projectId) },
    published: true,
  }).sort({ updatedAt: -1 }).lean();
  return NextResponse.json({
    articles: articles.map((a) => ({
      id: a._id.toString(),
      title: a.title,
      category: a.category,
      body: a.body,
      updatedAt: a.updatedAt,
    })),
  });
});

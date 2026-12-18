"use client";

import { PageHeader } from "@/components/shared/page-header";
import { AuditTable } from "@/components/shared/audit-table";

export default function AdminAuditPage() {
  return (
    <div>
      <PageHeader
        title="Global audit log"
        description="Every action across all projects, including sign-ins and admin changes."
        info={<p>A permanent, read-only record of every sign-in and change, in any project or this console. Entries not tied to a project show as Global.</p>}
      />
      <AuditTable endpoint="/api/admin/audit" showProject />
    </div>
  );
}

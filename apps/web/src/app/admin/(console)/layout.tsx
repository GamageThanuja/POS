import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { pageAdmin } from "@/lib/server/admin/page";
import { AdminShell } from "./admin-shell";

export const dynamic = "force-dynamic";

/** Every back-office page needs a back-office session (decision B1). */
export default async function ConsoleLayout({ children }: { children: ReactNode }) {
  const a = await pageAdmin();
  if (!a) redirect("/admin/login");
  return (
    <AdminShell user={a.user} csrf={a.csrfToken}>
      {children}
    </AdminShell>
  );
}

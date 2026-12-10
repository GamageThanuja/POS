import { redirect } from "next/navigation";
import { pageAdmin } from "@/lib/server/admin/page";
import { AdminLogin } from "./admin-login";

export const dynamic = "force-dynamic";
export const metadata = { title: "Back office" };

/** Back-office login: owners and managers, email and password (decision B1). */
export default async function AdminLoginPage() {
  if (await pageAdmin()) redirect("/admin");
  return <AdminLogin />;
}

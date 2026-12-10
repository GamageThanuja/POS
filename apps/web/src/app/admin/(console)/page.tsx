import { redirect } from "next/navigation";

/** The back office opens on its only page so far. */
export default function AdminHome() {
  redirect("/admin/qr");
}

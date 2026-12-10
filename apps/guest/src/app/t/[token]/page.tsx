import type { Metadata } from "next";
import { GuestScreen } from "./guest-screen";

export const metadata: Metadata = { title: "Menu" };

/** A table's QR menu (FR-QR-02). Everything loads from /g/api/t/<token>. */
export default async function TablePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <GuestScreen token={token} />;
}

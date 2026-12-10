import type { Permission } from "@pos/core/auth";

/**
 * Every API route with who may call it (CLAUDE.md rule 13; prompt §9.4). The
 * authorization-matrix test fails when a route file has no entry here, and
 * checks each entry against every role. Add new routes as they are built.
 *
 * - public: anyone (health, device enrolment)
 * - device: a device cookie, no session (PIN pad actions)
 * - session: a logged-in user on an enrolled device
 * - permission: the session user's role must allow it (or get approval)
 * - approverPermission: the PIN typed in must belong to a role allowed to do it
 * - admin: a back-office session (bo_session cookie; owners and managers, P2-QR)
 */
export interface RouteSpec {
  path: string;
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  auth: "public" | "device" | "session" | "admin";
  permission?: Permission;
  approverPermission?: Permission | "any";
}

export const ROUTES: RouteSpec[] = [
  { path: "/api/health", method: "GET", auth: "public" },
  { path: "/api/health/ready", method: "GET", auth: "public" },
  { path: "/api/devices/enrol", method: "POST", auth: "public" },
  { path: "/api/auth/login", method: "POST", auth: "device" },
  { path: "/api/auth/session", method: "GET", auth: "session" },
  { path: "/api/auth/logout", method: "POST", auth: "session" },
  { path: "/api/approvals", method: "POST", auth: "session", approverPermission: "any" },
  // POS1 order and payment (docs/plans/POS1.md §3).
  { path: "/api/pos/menu", method: "GET", auth: "session" },
  { path: "/api/pos/tables", method: "GET", auth: "session" },
  { path: "/api/orders", method: "GET", auth: "session" },
  { path: "/api/orders", method: "POST", auth: "session", permission: "order.take" },
  { path: "/api/orders/[id]", method: "GET", auth: "session" },
  { path: "/api/orders/[id]/lines", method: "POST", auth: "session", permission: "order.take" },
  {
    path: "/api/orders/[id]/void-line",
    method: "POST",
    auth: "session",
    permission: "order.void_line",
  },
  {
    path: "/api/orders/[id]/void",
    method: "POST",
    auth: "session",
    permission: "order.void_order",
  },
  { path: "/api/orders/[id]/pay", method: "POST", auth: "session", permission: "payment.take" },
  // M6 kitchen display (docs/plans/M6.md).
  { path: "/api/kds", method: "GET", auth: "session", permission: "kds.use" },
  { path: "/api/kds/sold-out", method: "POST", auth: "session", permission: "kds.sold_out" },
  {
    path: "/api/kds/tickets/[id]/accept",
    method: "POST",
    auth: "session",
    permission: "kds.use",
  },
  {
    path: "/api/kds/tickets/[id]/line",
    method: "POST",
    auth: "session",
    permission: "kds.use",
  },
  {
    path: "/api/kds/tickets/[id]/finish",
    method: "POST",
    auth: "session",
    permission: "kds.use",
  },
  {
    path: "/api/kds/tickets/[id]/serve",
    method: "POST",
    auth: "session",
    permission: "kds.use",
  },
  {
    path: "/api/kds/tickets/[id]/recall",
    method: "POST",
    auth: "session",
    permission: "kds.use",
  },
  {
    path: "/api/kds/tickets/[id]/reject",
    method: "POST",
    auth: "session",
    permission: "kds.use",
  },
  // RET1 returns of paid bills (docs/plans/RET1.md).
  { path: "/api/bills", method: "GET", auth: "session", permission: "bill.refund" },
  {
    path: "/api/bills/[id]/returns",
    method: "GET",
    auth: "session",
    permission: "bill.refund",
  },
  {
    path: "/api/bills/[id]/returns",
    method: "POST",
    auth: "session",
    permission: "bill.refund",
  },
  // POS2 (docs/plans/POS2.md).
  {
    path: "/api/orders/[id]/discount",
    method: "POST",
    auth: "session",
    permission: "order.discount",
  },
  {
    path: "/api/orders/[id]/line-price",
    method: "POST",
    auth: "session",
    permission: "order.price_change",
  },
  { path: "/api/orders/[id]/prebill", method: "POST", auth: "session", permission: "bill.prebill" },
  { path: "/api/orders/[id]/split", method: "POST", auth: "session", permission: "bill.split" },
  { path: "/api/orders/[id]/unsplit", method: "POST", auth: "session", permission: "bill.split" },
  {
    path: "/api/orders/[id]/transfer",
    method: "POST",
    auth: "session",
    permission: "table.manage",
  },
  {
    path: "/api/orders/[id]/move-lines",
    method: "POST",
    auth: "session",
    permission: "table.manage",
  },
  {
    path: "/api/orders/[id]/merge-tables",
    method: "POST",
    auth: "session",
    permission: "table.manage",
  },
  { path: "/api/orders/[id]/release", method: "POST", auth: "session", permission: "table.manage" },
  { path: "/api/bills/[id]", method: "GET", auth: "session" },
  {
    path: "/api/orders/[id]/price-list",
    method: "POST",
    auth: "session",
    permission: "order.price_list",
  },
  // P2-QR: QR orders on the POS (docs/plans/P2-QR.md §5).
  { path: "/api/pos/qr", method: "GET", auth: "session" },
  { path: "/api/pos/qr/[id]/approve", method: "POST", auth: "session", permission: "order.take" },
  { path: "/api/pos/qr/[id]/reject", method: "POST", auth: "session", permission: "order.take" },
  {
    path: "/api/pos/qr/calls/[id]/done",
    method: "POST",
    auth: "session",
    permission: "order.take",
  },
  // P2-QR: back office (docs/plans/P2-QR.md §4).
  { path: "/api/admin/auth/login", method: "POST", auth: "public" },
  { path: "/api/admin/auth/session", method: "GET", auth: "admin" },
  { path: "/api/admin/auth/logout", method: "POST", auth: "admin" },
  { path: "/api/admin/qr", method: "GET", auth: "admin" },
  { path: "/api/admin/qr", method: "POST", auth: "admin" },
  { path: "/api/admin/qr/tables/[id]", method: "POST", auth: "admin" },
  { path: "/api/admin/qr/tables/[id]/rotate", method: "POST", auth: "admin" },
];

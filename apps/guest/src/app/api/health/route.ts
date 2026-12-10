export const dynamic = "force-dynamic";

/** Liveness for Docker and Caddy. */
export function GET() {
  return new Response(JSON.stringify({ ok: true }), {
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
}

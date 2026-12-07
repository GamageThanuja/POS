/** Liveness: the web process is up. Used by the Docker HEALTHCHECK. */
export const dynamic = "force-dynamic";

export function GET() {
  return Response.json(
    { status: "ok", service: "web" },
    { headers: { "cache-control": "no-store" } },
  );
}

// Temporary preview-only probe: reports the Node.js version Vercel runs. Never merge.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export function GET() {
  return Response.json({ node: process.version, v8: process.versions.v8 });
}

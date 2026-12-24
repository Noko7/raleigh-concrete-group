import { NextResponse } from "next/server";

import { parseQuoEvent, verifyQuoSignature } from "@/lib/crm/quo-core";
import { handleQuoMessage, QUO_WEBHOOK_SECRET } from "@/lib/crm/quo-replies";

export const dynamic = "force-dynamic";

// Quo's message.received webhook: a customer with an open quote or a booked job texted back. Checked against
// QUO_WEBHOOK_SECRET before anything is read from it, then recorded on the job, and if it needs an answer the owner
// and the contractor are alerted. A 2xx tells Quo it arrived; a 5xx makes it retry, which is what we want if saving failed.
export async function POST(request: Request) {
  const raw = await request.text();
  if (raw.length > 2_000_000) return new NextResponse("Too large", { status: 413 });
  const check = verifyQuoSignature({
    secret: QUO_WEBHOOK_SECRET,
    rawBody: raw,
    id: request.headers.get("webhook-id"),
    timestamp: request.headers.get("webhook-timestamp"),
    signature: request.headers.get("webhook-signature"),
    nowSeconds: Math.floor(Date.now() / 1000),
  });
  if (!check.ok) {
    console.warn("[quo-webhook] refused:", check.reason);
    return new NextResponse("Unauthorized", { status: 401 });
  }
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return new NextResponse("Bad request", { status: 400 });
  }
  const event = parseQuoEvent(json);
  if (event.kind === "ignored") return NextResponse.json({ ok: true, ignored: true });
  if (event.kind === "malformed") {
    console.error("[quo-webhook] message.received without a message id");
    return new NextResponse("Bad request", { status: 400 });
  }
  try {
    // The outcome only; never the number or the text.
    console.info("[quo-webhook]", event.id, await handleQuoMessage(event));
    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error("[quo-webhook] failed", event.id, (e as Error).message);
    return new NextResponse("Try again", { status: 500 });
  }
}

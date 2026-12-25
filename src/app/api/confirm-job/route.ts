import { NextResponse } from "next/server";

import { notifyUnconfirmed } from "@/lib/crm/notify";
import { getStaffPhoneById, recordJobConfirmation } from "@/lib/crm/queries";
import { clientIp, rateLimit } from "@/lib/rate-limit";

// From the 2-day reminder link. Confirm locks the job in; reschedule pings owner and contractor.
export async function POST(request: Request) {
  let body: { token?: unknown; action?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid request." }, { status: 400 });
  }

  const token = typeof body.token === "string" ? body.token : "";
  const action = body.action === "confirm" || body.action === "reschedule" ? body.action : null;
  if (!action) return NextResponse.json({ ok: false, error: "Invalid request." }, { status: 400 });

  if (await rateLimit(`confirm:${clientIp(request)}`, 20, 10 * 60 * 1000)) {
    return NextResponse.json(
      { ok: false, error: "Too many attempts. Please give us a call." },
      { status: 429 },
    );
  }

  const result = await recordJobConfirmation(token, action);
  if (!result.ok) return NextResponse.json(result, { status: 400 });

  if (action === "reschedule" && result.quote) {
    // The reschedule link pages the owner and contractor. Without this, a holder of the (leaked)
    // reminder link could re-press it and page the crew repeatedly. Cap the paging to once per job
    // per 30 min; the customer still always gets an "ok" so their action looks successful either way.
    const alreadyPaged = await rateLimit(`reschedule-notify:${token}`, 1, 30 * 60 * 1000);
    if (!alreadyPaged) {
      try {
        const phone = result.quote.assigned_to ? await getStaffPhoneById(result.quote.assigned_to) : null;
        await notifyUnconfirmed(result.quote, phone);
      } catch {
        // texting must never fail the customer's action
      }
    }
  }

  return NextResponse.json({ ok: true });
}

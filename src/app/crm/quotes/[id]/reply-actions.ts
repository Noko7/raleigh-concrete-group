"use server";

import { revalidatePath } from "next/cache";

import { getSession } from "@/lib/crm/auth";
import { addEvent, getQuote } from "@/lib/crm/queries";
import type { ScheduleState } from "./types";

// "I've called or texted them": stops the owner's 48h reminder. Calls and texts from a personal phone don't show in
// Quo, so this is the only way the site hears about them. The owner, or the contractor on the job.
export async function markReplyHandled(_prev: ScheduleState, formData: FormData): Promise<ScheduleState> {
  const session = await getSession();
  if (!session) return { ok: false, error: "Your session expired. Please sign in again." };
  const id = String(formData.get("id") ?? "");
  if (!id) return { ok: false, error: "Missing job id." };
  // RLS: a contractor can load only their own jobs.
  if (!(await getQuote(session, id))) return { ok: false, error: "You don't have access to this job." };
  // The newest text the page showed; one that arrived since is still waiting.
  const shown = Date.parse(String(formData.get("through") ?? ""));
  const through = new Date(Number.isNaN(shown) ? Date.now() : Math.min(shown, Date.now())).toISOString();
  if (!(await addEvent(session, id, "customer_reply_handled", { through }))) {
    return { ok: false, error: "Could not save. Check your access and try again." };
  }
  revalidatePath(`/crm/quotes/${id}`);
  revalidatePath("/job/[token]", "page");
  return { ok: true };
}

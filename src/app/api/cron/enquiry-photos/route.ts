import { NextRequest, NextResponse } from "next/server";
import { cronAuthorised } from "@/lib/cron-auth";
import { deleteOldEnquiryPhotos } from "@/lib/enquiries";

/**
 * Deleting photos sent with website enquiries once they have done their job
 * (src/lib/enquiries.ts): 30 days after the callback is marked done, 90 days
 * after it came in otherwise, at once for one deleted. Run nightly by the
 * reminders timer (scripts/send-reminders.sh).
 */
export async function POST(req: NextRequest) {
  if (!cronAuthorised(req)) {
    console.warn("[CRON] Rejected enquiry photos run: bad or missing CRON_SECRET");
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  return NextResponse.json({ deleted: await deleteOldEnquiryPhotos() });
}

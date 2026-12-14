import { after } from "next/server";
import { dispatchNotifications } from "@/lib/telegram";
import { fail, hubServer, readJson, reply, verifiedUser, HttpError } from "@/lib/server";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const user = await verifiedUser(request);
    const { id, category, message, page } = await readJson(request, 8192);
    if (typeof id !== "string" || !/^[0-9a-f-]{36}$/.test(id) || typeof message !== "string" || typeof category !== "string")
      throw new HttpError(400, "Choose a category and enter your message.");
    await hubServer("feedback", user.id, { id, category, message, page: typeof page === "string" ? page : "/" });
    after(async () => { try { await dispatchNotifications(user.id); } catch { /* cron retries */ } });
    return reply({ id });
  } catch (error) { return fail(error); }
}

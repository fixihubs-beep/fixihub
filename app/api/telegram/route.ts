import { createTopics, detectGroups, groupStatus, sendTests, telegramConfig, TOPICS, dispatchNotifications } from "@/lib/telegram";
import { fail, hubServer, readJson, reply, verifiedUser, HttpError } from "@/lib/server";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

async function superadmin(request: Request) {
  const user = await verifiedUser(request);
  const config = await telegramConfig(user.id);
  if (!config.is_superadmin) throw new HttpError(403, "Superadmin access required.");
  return { user, config };
}

// Superadmin: Telegram status (never returns the bot token).
export async function GET(request: Request) {
  try {
    const { config } = await superadmin(request);
    const configured = !!process.env.TELEGRAM_BOT_TOKEN;
    let group = null, groupError = "";
    if (configured && config.chat_id) { try { group = await groupStatus(config.chat_id); } catch (e) { groupError = (e as Error).message; } }
    return reply({ configured, chat_id: config.chat_id, topics: config.topics, off: config.off, group, groupError,
      list: TOPICS.map(t => ({ kind: t.kind, name: t.name, about: t.about })) });
  } catch (error) { return fail(error); }
}

// Superadmin actions: detect | use | setup | test | flush
export async function POST(request: Request) {
  try {
    const { user, config } = await superadmin(request);
    if (!process.env.TELEGRAM_BOT_TOKEN) throw new HttpError(400, "Add TELEGRAM_BOT_TOKEN in Vercel first, then redeploy.");
    const { action, chat_id } = await readJson(request);
    try {
      if (action === "detect") return reply({ groups: await detectGroups() });
      if (action === "use") {
        if (typeof chat_id !== "string" || !/^-?\d{5,20}$/.test(chat_id)) throw new HttpError(400, "Invalid group ID.");
        const status = await groupStatus(chat_id);
        await hubServer("telegram.save", user.id, { chat_id, topics: chat_id === config.chat_id ? config.topics : {} });
        return reply({ ok: true, group: status });
      }
      if (!config.chat_id) throw new HttpError(400, "Choose the Telegram group first.");
      if (action === "setup") {
        const status = await groupStatus(config.chat_id);
        if (!status.topics_enabled) throw new HttpError(400, "Turn on Topics in the Telegram group settings first.");
        if (!status.bot_admin || !status.can_manage_topics) throw new HttpError(400, `Make ${status.bot} an admin with “Manage topics” permission first.`);
        const topics = await createTopics(config.chat_id, config.topics);
        await hubServer("telegram.save", user.id, { topics });
        return reply({ ok: true, topics });
      }
      if (action === "reset") { await hubServer("telegram.save", user.id, { topics: {} }); return reply({ ok: true }); }
      if (action === "test") return reply({ results: await sendTests(config.chat_id, config.topics) });
      if (action === "flush") return reply(await dispatchNotifications());
    } catch (e) {
      if (e instanceof HttpError) throw e;
      throw new HttpError(502, "Telegram says: " + (e as Error).message);
    }
    throw new HttpError(400, "Unknown action.");
  } catch (error) { return fail(error); }
}

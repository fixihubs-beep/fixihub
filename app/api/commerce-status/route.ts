export const dynamic = "force-dynamic";
// Tells the browser which server-side integrations are configured (never the values).
export function GET() {
  return Response.json({
    ready: !!process.env.SUPABASE_SERVICE_ROLE_KEY,
    chip: !!(process.env.CHIP_SECRET_KEY && process.env.CHIP_BRAND_ID),
    chip_mode: process.env.CHIP_SECRET_KEY ? (process.env.CHIP_TEST_MODE === "true" ? "test" : "live") : "off",
    telegram: !!(process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID),
    site: !!process.env.SITE_URL,
  }, { headers: { "Cache-Control": "no-store" } });
}

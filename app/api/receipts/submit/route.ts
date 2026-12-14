import { after } from "next/server";
import { dispatchNotifications } from "@/lib/telegram";
import { RECEIPT_LIMIT, RECEIPT_TYPES, validateReceiptSignature } from "@/lib/receipt-validation";
import { adminClient, fail, hubServer, readJson, reply, verifiedUser, HttpError } from "@/lib/server";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Manual DuitNow QR backup: the receipt is uploaded straight to private storage,
// then this route checks the file's real type before recording it for staff review.
export async function POST(request: Request) {
  try {
    const user = await verifiedUser(request);
    const { path, reference } = await readJson(request);
    if (typeof path !== "string" || path.length > 240 || typeof reference !== "string" || reference.trim().length < 3 || reference.length > 120)
      throw new HttpError(400, "Enter a valid receipt and transfer reference.");
    const uuid = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
    if (!new RegExp(`^${user.id}/${uuid}/${uuid}\\.(png|jpg|pdf)$`).test(path)) throw new HttpError(403, "Receipt access denied.");
    const downloaded = await adminClient().storage.from("fixihub-receipts").download(path);
    if (downloaded.error || !downloaded.data) throw new HttpError(400, "Receipt unavailable. Please upload it again.");
    const file = downloaded.data, type = file.type.split(";")[0];
    if (!file.size || file.size > RECEIPT_LIMIT || !RECEIPT_TYPES.includes(type)) throw new HttpError(400, "Use a JPG, PNG or PDF up to 10 MB.");
    try { validateReceiptSignature(new Uint8Array(await file.slice(0, 8).arrayBuffer()), type); }
    catch { throw new HttpError(400, "The file content does not match its type."); }
    const result = await hubServer("receipt.finalize", user.id, { path, reference: reference.trim() });
    after(async () => { try { await dispatchNotifications(user.id); } catch { /* cron retries */ } });
    return reply(result);
  } catch (error) { return fail(error); }
}

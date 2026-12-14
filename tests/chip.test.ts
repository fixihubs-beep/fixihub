import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, createSign } from "node:crypto";
import { signatureValid } from "../lib/chip";
test("CHIP callback signature: valid accepted, tampered or missing rejected", async () => {
  const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  process.env.CHIP_PUBLIC_KEY = publicKey.export({ type: "spki", format: "pem" }).toString();
  process.env.CHIP_SECRET_KEY = "x"; process.env.CHIP_BRAND_ID = "y";
  const body = JSON.stringify({ id: "purchase-1", status: "paid" });
  const sig = createSign("RSA-SHA256").update(body).sign(privateKey).toString("base64");
  assert.equal(await signatureValid(body, sig), true);
  assert.equal(await signatureValid(body.replace("paid", "PAID"), sig), false);
  assert.equal(await signatureValid(body, null), false);
});

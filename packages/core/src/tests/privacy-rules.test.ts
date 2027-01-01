import { test } from "node:test";
import assert from "node:assert/strict";
import { createMasker } from "../common/privacy/mask";

/** Cases taken from redact's own tests (MIT): the rules Colmena adapted still find the same values. */
function kinds(text: string) {
  const masker = createMasker({ deny: ["Mateo Castro", "oem"], allow: ["press@acme.test"] }, "k");
  masker.collect(text);
  return masker
    .finish()
    .mask(text)
    .replace(/_[0-9a-f]{10}>/g, ">");
}
const fake = (...parts: string[]) => parts.join("");

test("the rules mask what is private", () => {
  for (const [text, expected] of [
    ["Mail anna@bell.test now", "Mail <EMAIL_ADDRESS> now"],
    ["card 4111 1111 1111 1111.", "card <CREDIT_CARD>."],
    ["pay GB82 WEST 1234 5698 7654 32 NOW", "pay <IBAN_CODE> NOW"],
    ["host 203.0.113.9 and 2001:db8::8a2e:370:7334", "host <IP_ADDRESS> and <IP_ADDRESS>"],
    ["ring +44 20 7946 0958", "ring <PHONE_NUMBER>"],
    [fake("key gh", "p_", "a1B2c3D4e5F6g7H8i9J0k1L2"), "key <SECRET>"],
    ["It is DB_PASSWORD=hunter2hunter2.", "It is DB_PASSWORD=<SECRET>."],
    ["postgres://app:s3cr3t@localhost:5432/x", "postgres://app:<SECRET>@localhost:5432/x"],
    ["Authorization: Basic ZGVtbzpwYXNzd29yZDEyMw==", "Authorization: Basic <SECRET>"],
    ["Mateo Castro wrote it, and oem too", "<DENYLIST> wrote it, and <DENYLIST> too"],
  ])
    assert.equal(kinds(text), expected, text);
});

test("the rules leave ordinary code and allowed values alone", () => {
  for (const text of [
    "const port = 8080; const version = '1.2.3';",
    "127.0.0.1 and localhost",
    "process.env.API_KEY",
    "write to press@acme.test",
    "a poem about Oembed",
    "git@github.com:digita1web/Colmena.git",
  ])
    assert.equal(kinds(text), text, text);
});

import test from "node:test";
import assert from "node:assert/strict";
import {
  isCallOptOutKeyword,
  isWithinLocalCallWindow,
  normalizePhoneForConsent,
  toE164Bangladesh,
} from "../../lib/ai-automation/validation.mjs";

test("normalizes Bangladesh mobile numbers for consent lookup", () => {
  assert.equal(normalizePhoneForConsent("01712345678"), "8801712345678");
  assert.equal(normalizePhoneForConsent("+8801712345678"), "8801712345678");
  assert.equal(normalizePhoneForConsent("8801712345678"), "8801712345678");
});

test("converts valid Bangladesh mobile numbers to E.164", () => {
  assert.equal(toE164Bangladesh("01712345678"), "+8801712345678");
  assert.equal(toE164Bangladesh("+8801712345678"), "+8801712345678");
  assert.throws(() => toE164Bangladesh("012345"), /valid Bangladesh mobile number/);
});

test("enforces the inclusive 09:00 to exclusive 20:00 Dhaka call window", () => {
  assert.equal(isWithinLocalCallWindow(new Date("2026-12-06T02:59:00.000Z")), false); // 08:59
  assert.equal(isWithinLocalCallWindow(new Date("2026-12-06T03:00:00.000Z")), true);  // 09:00
  assert.equal(isWithinLocalCallWindow(new Date("2026-12-06T13:59:00.000Z")), true); // 19:59
  assert.equal(isWithinLocalCallWindow(new Date("2026-12-06T14:00:00.000Z")), false); // 20:00
});

test("recognizes explicit WhatsApp call opt-out keywords only", () => {
  assert.equal(isCallOptOutKeyword(" STOP "), true);
  assert.equal(isCallOptOutKeyword("কল বন্ধ"), true);
  assert.equal(isCallOptOutKeyword("please call me"), false);
});

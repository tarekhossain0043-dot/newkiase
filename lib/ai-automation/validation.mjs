export function normalizePhoneForConsent(phone) {
  const digits = String(phone || "").replace(/\D/g, "");
  if (digits.length === 11 && digits.startsWith("0")) return "88" + digits;
  if (digits.length === 13 && digits.startsWith("880")) return digits;
  return digits;
}

export function toE164Bangladesh(phone) {
  const digits = String(phone || "").replace(/\D/g, "");
  if (/^01[3-9]\d{8}$/.test(digits)) return "+88" + digits;
  if (/^8801[3-9]\d{8}$/.test(digits)) return "+" + digits;
  throw new Error("Customer phone must be a valid Bangladesh mobile number.");
}

export function isWithinLocalCallWindow(date = new Date(), timeZone = "Asia/Dhaka", startHour = 9, endHour = 20) {
  const hour = Number(new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hour: "2-digit",
    hourCycle: "h23",
  }).format(date));
  return hour >= startHour && hour < endHour;
}

const OPT_OUT_KEYWORDS = new Set(["stop", "stop all", "stop calls", "no calls", "বন্ধ", "কল বন্ধ", "কল করবেন না"]);

export function isCallOptOutKeyword(value) {
  return OPT_OUT_KEYWORDS.has(String(value || "").trim().toLocaleLowerCase());
}

// IBAN: رمز الدولة (حرفان) + رقمان للتحقق + حتى 30 حرفاً/رقماً، ويُتحقق منه بخوارزمية mod 97 (ISO 13616)
export function normalizeIban(value: unknown): { iban: string | null; error?: string } {
  const iban = String(value ?? "").toUpperCase().replace(/\s+/g, "")
  if (!iban) return { iban: null }
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(iban)) return { iban: null, error: "رقم الآيبان (IBAN) غير صحيح — يبدأ برمز الدولة ثم رقمين ثم رقم الحساب" }
  const digits = (iban.slice(4) + iban.slice(0, 4)).replace(/[A-Z]/g, (letter) => String(letter.charCodeAt(0) - 55))
  let remainder = 0
  for (const digit of digits) remainder = (remainder * 10 + Number(digit)) % 97
  return remainder === 1 ? { iban } : { iban: null, error: "رقم الآيبان (IBAN) غير صحيح — أرقام التحقق لا تطابق" }
}

export const normalizeSwift = (value: unknown): { swift: string | null; error?: string } => {
  const swift = String(value ?? "").trim().toUpperCase().replace(/\s+/g, "")
  if (!swift) return { swift: null }
  return /^[A-Z0-9]{8}([A-Z0-9]{3})?$/.test(swift) ? { swift } : { swift: null, error: "رمز السويفت (Swift Code) يجب أن يكون 8 أو 11 حرفاً/رقماً إنجليزياً" }
}

/** عرض الآيبان مجموعات من أربعة */
export const formatIban = (value: unknown) => String(value ?? "").replace(/\s+/g, "").replace(/(.{4})(?=.)/g, "$1 ")

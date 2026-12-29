import sql from "@/lib/database"

// أعمدة TIMESTAMP بلا منطقة تُخزَّن بتوقيت جلسة القاعدة (UTC على Neon، والتوقيت المحلي على الخوادم المحلية) وتصل
// المتصفح نصاً بلا منطقة فيقرؤها بتوقيته هو: عدّاد يبدأ من ساعتين وموعد يظهر متأخراً. نضيف المنطقة هنا قبل الإرسال.
const NAIVE_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/
const INSTANT_KEY = /(^|_)at$|_since$/

function zoneOffsetMs(utcMs: number, formatter: Intl.DateTimeFormat) {
  const p: Record<string, number> = {}
  for (const part of formatter.formatToParts(new Date(utcMs))) if (part.type !== "literal") p[part.type] = Number(part.value)
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(utcMs / 1000) * 1000
}

export function naiveTimestampToIso(value: string, formatter: Intl.DateTimeFormat): string {
  const wallMs = Date.parse(`${value}Z`)
  if (Number.isNaN(wallMs)) return value
  // مرّتان حتى يصح الناتج حول تغيير التوقيت الصيفي
  const first = wallMs - zoneOffsetMs(wallMs, formatter)
  return new Date(wallMs - zoneOffsetMs(first, formatter)).toISOString()
}

export function zoneFormatter(timeZone: string) {
  const options: Intl.DateTimeFormatOptions = {
    hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric",
  }
  return new Intl.DateTimeFormat("en-US", { ...options, timeZone })
}

function convert(value: any, formatter: Intl.DateTimeFormat, key = ""): any {
  if (typeof value === "string") return INSTANT_KEY.test(key) && NAIVE_TIMESTAMP.test(value) ? naiveTimestampToIso(value, formatter) : value
  if (Array.isArray(value)) return value.map((entry) => convert(entry, formatter))
  if (value && typeof value === "object" && !(value instanceof Date)) {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, convert(v, formatter, k)]))
  }
  return value
}

/** يحوّل حقول اللحظات (…_at، at، …_since) في نتيجة الاستعلام إلى ISO بمنطقة صريحة. التواريخ بلا وقت لا تتغيّر. */
export async function withZonedInstants<T>(data: T): Promise<T> {
  if (data == null) return data
  const [row] = await sql`SELECT current_setting('TimeZone') AS tz`
  let formatter: Intl.DateTimeFormat
  try {
    formatter = zoneFormatter(String(row?.tz || "UTC"))
  } catch {
    return data
  }
  return convert(data, formatter)
}

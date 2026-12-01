// أسرار مشفّرة بـ Windows DPAPI في ملف البيئة (للتثبيت على خادم العميل).
// أي متغير اسمه ينتهي بـ _ENC وقيمته "dpapi:<base64>" يُفكّ عند تشغيل الخادم ويوضع في الذاكرة فقط
// باسمه بدون _ENC (مثال: DATABASE_URL_ENC → DATABASE_URL). التشفير بنطاق LocalMachine: الملف المنسوخ
// إلى جهاز آخر لا يُفكّ ويتوقف التطبيق برسالة واضحة. التشفير: scripts/encrypt-env.ps1 على الخادم نفسه.
// على Render/Linux لا توجد متغيرات _ENC فلا يحدث شيء.
import { execFileSync } from "node:child_process"

const PREFIX = "dpapi:"
let done = false

export function decryptDpapiEnv(): void {
  if (done) return
  done = true

  const pending = Object.entries(process.env)
    .filter(([key, value]) => key.endsWith("_ENC") && key.length > 4 && typeof value === "string" && value.trim().startsWith(PREFIX))
    .map(([key, value]) => ({ key, target: key.slice(0, -4), data: value!.trim().slice(PREFIX.length) }))
  if (pending.length === 0) return

  if (process.platform !== "win32") {
    throw new Error(`[secure-env] ${pending.map((p) => p.key).join(", ")} مشفّرة بـ DPAPI ولا يمكن فكّها إلا على Windows`)
  }

  // استدعاء PowerShell واحد لكل الأسرار؛ القيم تمر عبر stdin (لا تظهر في سطر الأوامر)
  const script = [
    "$ErrorActionPreference='Stop'",
    "Add-Type -AssemblyName System.Security",
    "$items = [Console]::In.ReadToEnd() | ConvertFrom-Json",
    "$out = @{}",
    "foreach ($i in $items) {",
    "  try {",
    "    $b = [Security.Cryptography.ProtectedData]::Unprotect([Convert]::FromBase64String($i.data), $null, 'LocalMachine')",
    "    $out[$i.key] = @{ ok = $true; value = [Text.Encoding]::UTF8.GetString($b) }",
    "  } catch { $out[$i.key] = @{ ok = $false; value = $_.Exception.Message } }",
    "}",
    "[Console]::Out.Write(($out | ConvertTo-Json -Compress))",
  ].join("\n")

  let raw: string
  try {
    raw = execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script], {
      input: JSON.stringify(pending.map(({ key, data }) => ({ key, data }))),
      encoding: "utf8",
      windowsHide: true,
      timeout: 30_000,
    })
  } catch (error) {
    throw new Error(`[secure-env] تعذّر تشغيل PowerShell لفكّ الأسرار: ${(error as Error).message}`)
  }

  const results = JSON.parse(raw || "{}") as Record<string, { ok: boolean; value: string }>
  const failed: string[] = []
  for (const { key, target } of pending) {
    const result = results[key]
    if (result?.ok) process.env[target] = result.value
    else failed.push(key)
  }
  if (failed.length) {
    throw new Error(
      `[secure-env] فشل فكّ ${failed.join(", ")}: القيمة مشفّرة على جهاز آخر أو تالفة. أعد التشفير على هذا الخادم بـ scripts/encrypt-env.ps1`,
    )
  }
}

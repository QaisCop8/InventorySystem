// يُستدعى مرة واحدة عند تشغيل الخادم قبل تحميل أي مسار أو middleware:
// فكّ أسرار DPAPI (المتغيرات *_ENC) إلى process.env قبل أن تقرأها lib/database وغيرها.
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return
  const { decryptDpapiEnv } = await import("./lib/secure-env")
  decryptDpapiEnv()
  // خادم محلي مرتبط بالإدارة المركزية (NOON_INSTANCE_KEY): نبضة الحضور ورفع بريد الرسائل في الخلفية (lib/remote-sync.ts).
  // أي فشل هنا (لا إنترنت) لا يمنع تشغيل الخادم.
  if (process.env.NOON_INSTANCE_KEY) {
    try {
      const { startRemoteSync } = await import("./lib/remote-sync")
      startRemoteSync()
    } catch (error) {
      console.error("[remote-sync] start failed", error)
    }
  }
}

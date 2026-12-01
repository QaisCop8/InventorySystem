// يُستدعى مرة واحدة عند تشغيل الخادم قبل تحميل أي مسار أو middleware:
// فكّ أسرار DPAPI (المتغيرات *_ENC) إلى process.env قبل أن تقرأها lib/database وغيرها.
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return
  const { decryptDpapiEnv } = await import("./lib/secure-env")
  decryptDpapiEnv()
}

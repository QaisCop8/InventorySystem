// صفحات الزبائن العامة (بلا دخول): الطلب من المتجر /s، طلب الطاولة /t، البطاقة الرقمية /card، بوابة العملاء /portal، الاستبيان /survey،
// والخدمة الذاتية للموظف /ess (دخولها الخاص بها).
// لا يجوز أن يحوّلها أي حارس جلسة/شركة إلى صفحات الإدارة أو الدخول (public/sw.js يستعمل نفس القائمة).
export const PUBLIC_PAGE_RE = /^\/(?:(?:s|t|card|portal|survey)\/|ess(?:\/|$))/

export function isPublicPagePath(pathname: string | null | undefined) {
  return PUBLIC_PAGE_RE.test(String(pathname || ""))
}

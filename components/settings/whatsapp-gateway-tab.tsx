"use client"

import { tr } from "@/lib/i18n"
import { useEffect, useState } from "react"
import { CheckCircle2, Loader2, Save, Send, XCircle } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { useToast } from "@/hooks/use-toast"

// «واتساب» في إعدادات الرسائل: المزوّد (Meta Cloud API أو UltraMsg أو Green-API) + رسالة تجريبية + استعماله لرموز التحقق (lib/whatsapp-gateway.ts)

type Provider = "meta" | "ultramsg" | "greenapi" | "wasender"
type Settings = {
  enabled: boolean; provider: Provider; use_for_otp: boolean; country_code: string
  meta_phone_number_id: string; meta_waba_id: string; meta_doc_template_name: string; meta_doc_template_lang: string; meta_text_template_name: string; meta_text_template_lang: string; meta_access_token: string; meta_template_name: string; meta_template_lang: string; meta_api_version: string
  ultramsg_instance_id: string; ultramsg_token: string; wasender_token: string
  greenapi_url: string; greenapi_instance_id: string; greenapi_token: string
  has_meta_access_token?: boolean; has_ultramsg_token?: boolean; has_greenapi_token?: boolean; has_wasender_token?: boolean
}

const PROVIDERS: { key: Provider; label: string; hint: string }[] = [
  { key: "meta", label: "Meta Cloud API", hint: tr("الرسمي من واتساب — يحتاج حساب Meta Business وقالب مصادقة (authentication) معتمد. الرمز يُرسل داخل القالب.") },
  { key: "wasender", label: "WasenderAPI", hint: tr("بوابة: اربط رقم واتساب بمسح رمز QR في لوحة WasenderAPI، ثم انسخ API Access Token من تبويب Credentials في صفحة الجلسة.") },
  { key: "ultramsg", label: "UltraMsg", hint: tr("بوابة: اربط رقم واتساب عادياً بمسح رمز QR في لوحة UltraMsg، ثم انسخ Instance ID و Token.") },
  { key: "greenapi", label: "Green-API", hint: tr("بوابة: اربط رقم واتساب بمسح رمز QR في لوحة Green-API، ثم انسخ idInstance و apiTokenInstance.") },
]

async function call<T = any>(init?: RequestInit): Promise<T> {
  const response = await fetch("/api/whatsapp/gateway", { cache: "no-store", ...init, headers: { "Content-Type": "application/json" } })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(data?.error || `HTTP ${response.status}`)
  return data as T
}

export default function WhatsAppGatewayTab() {
  const { toast } = useToast()
  const [form, setForm] = useState<Settings | null>(null)
  const [saving, setSaving] = useState(false)
  const [testMobile, setTestMobile] = useState("")
  const [testMessage, setTestMessage] = useState("")
  const [testing, setTesting] = useState(false)
  const [templateBusy, setTemplateBusy] = useState(false)
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null)

  const load = async () => {
    try { setForm((await call<{ settings: Settings }>()).settings) }
    catch (error) { toast({ title: tr("خطأ"), description: error instanceof Error ? error.message : "", variant: "destructive" }) }
  }
  useEffect(() => { void load() }, []) // eslint-disable-line react-hooks/exhaustive-deps

  if (!form) return <div className="p-10 text-center text-muted-foreground">{tr("جاري تحميل البيانات...")}</div>
  const set = (patch: Partial<Settings>) => setForm({ ...form, ...patch })
  const secret = (has?: boolean) => (has ? tr("•••••• (محفوظ — اتركه فارغاً للإبقاء)") : "")

  const save = async () => {
    setSaving(true)
    try { await call({ method: "POST", body: JSON.stringify({ action: "save", settings: form }) }); toast({ title: tr("تم حفظ إعدادات واتساب") }); await load() }
    catch (error) { toast({ title: tr("تعذر الحفظ"), description: error instanceof Error ? error.message : "", variant: "destructive" }) }
    finally { setSaving(false) }
  }
  const test = async () => {
    setStatus(null)
    if (!testMobile.trim()) { setStatus({ ok: false, text: tr("أدخل رقم جوال للتجربة") }); return }
    setTesting(true)
    try {
      const result = await call<{ note?: string }>({ method: "POST", body: JSON.stringify({ action: "test", mobile: testMobile, message: testMessage.trim() || undefined }) })
      const text = form.provider === "meta" ? tr("تم إرسال الرمز التجريبي 123456 عبر القالب") : tr("تم إرسال الرسالة التجريبية بنجاح")
      setStatus({ ok: true, text: result?.note ? `${text} — ${result.note}` : text })
    } catch (error) { setStatus({ ok: false, text: error instanceof Error ? error.message : tr("فشل الإرسال") }) }
    finally { setTesting(false) }
  }

  // إنشاء قالب المصادقة في Meta (أو قراءة حالته) — يحفظ الإعدادات أولاً
  const makeTemplate = async () => {
    setStatus(null); setTemplateBusy(true)
    try {
      await call({ method: "POST", body: JSON.stringify({ action: "save", settings: form }) })
      const result = await call<{ created: boolean; name: string; language: string; status: string }>({ method: "POST", body: JSON.stringify({ action: "meta_template", name: form.meta_template_name || "noon_otp", language: form.meta_template_lang || "ar" }) })
      const approved = result.status === "APPROVED"
      setStatus({ ok: true, text: `${result.created ? tr("تم إنشاء القالب") : tr("القالب موجود")} «${result.name}» (${result.language}) — ${approved ? tr("معتمد، يمكنك إرسال رمز تجريبي") : tr("الحالة: {0} — انتظر الاعتماد ثم اضغط الزر مرة أخرى لمعرفة الحالة", result.status)}` })
      await load()
    } catch (error) { setStatus({ ok: false, text: error instanceof Error ? error.message : tr("تعذر إنشاء القالب") }) }
    finally { setTemplateBusy(false) }
  }

  const provider = PROVIDERS.find((item) => item.key === form.provider) || PROVIDERS[0]
  return (
    <div className="grid gap-5 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
      <Card>
        <CardContent className="space-y-4 pt-5">
          <label className="flex items-center justify-between gap-3 rounded-xl border bg-slate-50 px-4 py-3">
            <span><b>{tr("تفعيل واتساب")}</b><span className="block text-xs text-muted-foreground">{tr("بدونه لا تُرسل أي رسالة واتساب من النظام")}</span></span>
            <Switch checked={form.enabled} onCheckedChange={(value) => set({ enabled: value })} />
          </label>
          <label className="flex items-center justify-between gap-3 rounded-xl border bg-emerald-50/60 px-4 py-3">
            <span><b>{tr("استخدام واتساب لرموز التحقق")}</b><span className="block text-xs text-muted-foreground">{tr("تفعيل النقاط الذهبية واسترجاع بيانات الزبون في صفحات الطلب أونلاين (المتجر والطاولات) — يُرسل الرمز لجوال الزبون")}</span></span>
            <Switch checked={form.use_for_otp} onCheckedChange={(value) => set({ use_for_otp: value })} />
          </label>

          <div className="space-y-1.5">
            <Label>{tr("المزوّد")}</Label>
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
              {PROVIDERS.map((item) => (
                <button key={item.key} type="button" onClick={() => set({ provider: item.key })}
                  className={`rounded-xl border-2 px-3 py-2.5 text-sm font-bold transition ${form.provider === item.key ? "border-emerald-500 bg-emerald-50 text-emerald-800" : "border-slate-200 text-slate-600 hover:border-slate-300"}`}>{item.label}</button>
              ))}
            </div>
            <p className="text-xs leading-6 text-muted-foreground">{provider.hint}</p>
          </div>

          {form.provider === "meta" && (
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5"><Label>Phone number ID</Label><Input dir="ltr" autoComplete="off" value={form.meta_phone_number_id} onChange={(event) => set({ meta_phone_number_id: event.target.value })} /></div>
              <div className="space-y-1.5"><Label>WhatsApp Business Account ID</Label><Input dir="ltr" autoComplete="off" value={form.meta_waba_id} onChange={(event) => set({ meta_waba_id: event.target.value })} /></div>
              <div className="space-y-1.5"><Label>Access token</Label><Input dir="ltr" type="password" autoComplete="new-password" value={form.meta_access_token} onChange={(event) => set({ meta_access_token: event.target.value })} placeholder={secret(form.has_meta_access_token)} /></div>
              <div className="space-y-1.5"><Label>{tr("اسم قالب المصادقة")}</Label><Input dir="ltr" autoComplete="off" value={form.meta_template_name} onChange={(event) => set({ meta_template_name: event.target.value })} /></div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5"><Label>{tr("لغة القالب")}</Label><Input dir="ltr" autoComplete="off" value={form.meta_template_lang} onChange={(event) => set({ meta_template_lang: event.target.value })} /></div>
                <div className="space-y-1.5"><Label>{tr("إصدار API")}</Label><Input dir="ltr" autoComplete="off" value={form.meta_api_version} onChange={(event) => set({ meta_api_version: event.target.value })} /></div>
              </div>
              <p className="text-xs leading-6 text-muted-foreground sm:col-span-2">{tr("أنشئ في WhatsApp Manager قالباً من فئة Authentication مع زر «نسخ الرمز» وانتظر اعتماده، ثم اكتب اسمه ولغته كما هي في Meta. استعمل Access token دائماً (System User) لا المؤقت.")}</p>
              <div className="space-y-1.5"><Label>{tr("قالب إرسال المستندات (اختياري)")}</Label><Input dir="ltr" autoComplete="off" value={form.meta_doc_template_name} onChange={(event) => set({ meta_doc_template_name: event.target.value })} /></div>
              <div className="space-y-1.5"><Label>{tr("قالب الرسائل النصية (اختياري)")}</Label><Input dir="ltr" autoComplete="off" value={form.meta_text_template_name} onChange={(event) => set({ meta_text_template_name: event.target.value })} /></div>
              <div className="space-y-1.5"><Label>{tr("لغة قالب الرسائل النصية")}</Label><Input dir="ltr" autoComplete="off" value={form.meta_text_template_lang} onChange={(event) => set({ meta_text_template_lang: event.target.value })} /></div>
              <div className="space-y-1.5"><Label>{tr("لغة قالب المستندات")}</Label><Input dir="ltr" autoComplete="off" value={form.meta_doc_template_lang} onChange={(event) => set({ meta_doc_template_lang: event.target.value })} /></div>
              <p className="text-xs leading-6 text-muted-foreground sm:col-span-2">{tr("لإرسال الفواتير والسندات PDF بزر «إرسال مباشر»: Meta تسمح بإرسال ملف حر فقط لزبون راسلك خلال 24 ساعة. لغير ذلك أنشئ قالب Utility بترويسة Document ونص فيه متغيّر واحد {{1}} واكتب اسمه هنا.")}</p>
              <div className="sm:col-span-2"><Button type="button" variant="outline" onClick={() => void makeTemplate()} disabled={templateBusy}>{templateBusy ? <Loader2 className="me-2 h-4 w-4 animate-spin" /> : <Send className="me-2 h-4 w-4" />}{tr("إنشاء قالب المصادقة في Meta / معرفة حالته")}</Button>
                <small className="ms-2 text-xs text-muted-foreground">{tr("يُنشأ باسم الحقل أعلاه (أو noon_otp) مع زر «نسخ الرمز» — يحتاج WhatsApp Business Account ID")}</small></div>
            </div>
          )}
          {form.provider === "wasender" && (
            <div className="space-y-1.5"><Label>API Access Token</Label><Input dir="ltr" type="password" autoComplete="new-password" value={form.wasender_token} onChange={(event) => set({ wasender_token: event.target.value })} placeholder={secret(form.has_wasender_token)} />
              <small className="text-xs text-muted-foreground">{tr("التجربة المجانية: رسالة واحدة في الدقيقة.")}</small></div>
          )}
          {form.provider === "ultramsg" && (
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5"><Label>Instance ID</Label><Input dir="ltr" autoComplete="off" value={form.ultramsg_instance_id} onChange={(event) => set({ ultramsg_instance_id: event.target.value })} placeholder="instance12345" /></div>
              <div className="space-y-1.5"><Label>Token</Label><Input dir="ltr" type="password" autoComplete="new-password" value={form.ultramsg_token} onChange={(event) => set({ ultramsg_token: event.target.value })} placeholder={secret(form.has_ultramsg_token)} /></div>
            </div>
          )}
          {form.provider === "greenapi" && (
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="space-y-1.5"><Label>apiUrl</Label><Input dir="ltr" autoComplete="off" value={form.greenapi_url} onChange={(event) => set({ greenapi_url: event.target.value })} /></div>
              <div className="space-y-1.5"><Label>idInstance</Label><Input dir="ltr" autoComplete="off" value={form.greenapi_instance_id} onChange={(event) => set({ greenapi_instance_id: event.target.value })} /></div>
              <div className="space-y-1.5"><Label>apiTokenInstance</Label><Input dir="ltr" type="password" autoComplete="new-password" value={form.greenapi_token} onChange={(event) => set({ greenapi_token: event.target.value })} placeholder={secret(form.has_greenapi_token)} /></div>
            </div>
          )}

          <div className="max-w-[220px] space-y-1.5"><Label>{tr("مفتاح الدولة")}</Label><Input dir="ltr" autoComplete="off" value={form.country_code} onChange={(event) => set({ country_code: event.target.value })} /><small className="text-xs text-muted-foreground">{tr("059/056 ⇐ 970، وبقية 05 ⇐ 972")}</small></div>
          <div className="flex justify-end"><Button onClick={() => void save()} disabled={saving}>{saving ? <Loader2 className="me-2 h-4 w-4 animate-spin" /> : <Save className="me-2 h-4 w-4" />}{tr("حفظ الإعدادات")}</Button></div>
        </CardContent>
      </Card>
      <Card>
        <CardContent className="space-y-3 pt-5">
          <h3 className="font-bold">{tr("اختبار واتساب")}</h3>
          <p className="text-xs text-muted-foreground">{tr("احفظ الإعدادات أولاً. مع Meta يُرسل الرمز التجريبي 123456 عبر قالب المصادقة.")}</p>
          <div className="space-y-1.5"><Label>{tr("رقم جوال للتجربة")}</Label><Input dir="ltr" value={testMobile} onChange={(event) => setTestMobile(event.target.value)} placeholder="05xxxxxxxx" /></div>
          {form.provider !== "meta" && <div className="space-y-1.5"><Label>{tr("نص الرسالة التجريبية (اختياري)")}</Label><Input value={testMessage} onChange={(event) => setTestMessage(event.target.value)} /></div>}
          <Button variant="outline" onClick={() => void test()} disabled={testing}>{testing ? <Loader2 className="me-2 h-4 w-4 animate-spin" /> : <Send className="me-2 h-4 w-4" />}{form.provider === "meta" ? tr("إرسال رمز تجريبي") : tr("رسالة تجريبية")}</Button>
          {status && <p className={`flex items-start gap-2 rounded-xl px-3 py-2 text-sm ${status.ok ? "bg-emerald-50 text-emerald-800" : "bg-rose-50 text-rose-700"}`}>{status.ok ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" /> : <XCircle className="mt-0.5 h-4 w-4 shrink-0" />}<span className="break-all">{status.text}</span></p>}
        </CardContent>
      </Card>
    </div>
  )
}

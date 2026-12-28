"use client"

import { tr, appDir } from "@/lib/i18n"
import { VoucherListHero } from "@/components/common/voucher-list-shell"
import { useEffect, useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import "@/components/task-orders/task-orders.css"
import { ClipboardCheck, GripVertical, Plus, Save, Trash2 } from "lucide-react"

type Field = { label: string; field_type: string; max_length: string; is_required: boolean }
const FIELD_TYPES = [["text", tr("نص قصير")], ["textarea", tr("نص طويل")], ["integer", tr("عدد صحيح")], ["decimal", tr("عدد عشري")], ["date", tr("تاريخ")], ["boolean", tr("نعم / لا")]]

export function ChecklistDesigner() {
  const [name, setName] = useState("")
  const [description, setDescription] = useState("")
  const [fields, setFields] = useState<Field[]>([])
  const [templates, setTemplates] = useState<any[]>([])
  const [selectedTemplateId, setSelectedTemplateId] = useState<number | null>(null)
  const [dragIndex, setDragIndex] = useState<number | null>(null)
  const [message, setMessage] = useState("")
  const [messageType, setMessageType] = useState<"success" | "error" | null>(null)
  const [isSaving, setIsSaving] = useState(false)
  const load = () => fetch("/api/order-checklists").then((response) => response.json()).then(setTemplates)
  useEffect(() => { void load() }, [])
  useEffect(() => {
    if (!message || messageType !== "success") return
    const timeoutId = window.setTimeout(() => {
      setMessage("")
      setMessageType(null)
    }, 3000)
    return () => window.clearTimeout(timeoutId)
  }, [message, messageType])

  const updateField = (index: number, patch: Partial<Field>) => setFields((current) => current.map((field, i) => i === index ? { ...field, ...patch } : field))
  const addField = () => setFields((current) => [...current, { label: "", field_type: "text", max_length: "", is_required: false }])
  const resetDesigner = () => { setSelectedTemplateId(null); setName(""); setDescription(""); setFields([]); setMessage(""); setMessageType(null) }
  const editTemplate = (template: any) => {
    setSelectedTemplateId(Number(template.id))
    setName(String(template.name || ""))
    setDescription(String(template.description || ""))
    setFields((template.fields || []).map((field: any) => ({
      label: String(field.label || ""), field_type: String(field.field_type || "text"),
      max_length: field.max_length == null ? "" : String(field.max_length), is_required: Boolean(field.is_required),
    })))
    setMessage("")
    setMessageType(null)
  }
  const moveField = (target: number) => {
    if (dragIndex === null || dragIndex === target) return
    setFields((current) => { const next = [...current]; const [field] = next.splice(dragIndex, 1); next.splice(target, 0, field); return next })
    setDragIndex(null)
  }
  const save = async () => {
    setMessage("")
    setMessageType(null)
    if (!name.trim()) {
      setMessage(tr("يرجى إدخال اسم قائمة التحقق"))
      setMessageType("error")
      return
    }
    if (!fields.some((field) => field.label.trim())) {
      setMessage(tr("يرجى إضافة حقل واحد على الأقل وكتابة عنوانه"))
      setMessageType("error")
      return
    }
    const normalizedName = name.trim().toLocaleLowerCase()
    const duplicateName = templates.some((template) =>
      Number(template.id) !== Number(selectedTemplateId) &&
      String(template.name || "").trim().toLocaleLowerCase() === normalizedName
    )
    if (duplicateName) {
      setMessage(tr("اسم قائمة التحقق مستخدم مسبقاً"))
      setMessageType("error")
      return
    }

    setIsSaving(true)
    try {
      const validFields = fields.filter((field) => field.label.trim())
      const response = await fetch("/api/order-checklists", { method: selectedTemplateId ? "PUT" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: selectedTemplateId, name: name.trim(), description, fields: validFields }) })
      const result = await response.json()
      setMessage(response.ok ? (selectedTemplateId ? tr("تم تحديث قائمة التحقق بنجاح") : tr("تم حفظ القائمة بنجاح")) : result.error || tr("تعذر حفظ قائمة التحقق"))
      setMessageType(response.ok ? "success" : "error")
      if (response.ok) { setSelectedTemplateId(null); setName(""); setDescription(""); setFields([]); void load() }
    } catch {
      setMessage(tr("تعذر الاتصال بالخادم أثناء حفظ قائمة التحقق"))
      setMessageType("error")
    } finally {
      setIsSaving(false)
    }
  }
  const previewControl = (field: Field) => {
    if (field.field_type === "textarea") return <Textarea disabled placeholder={tr("إجابة المستخدم")} />
    if (field.field_type === "boolean") return <label className="tko-check"><input type="checkbox" className="h-4 w-4" disabled />{tr(" تم التحقق")}</label>
    return <Input disabled type={field.field_type === "date" ? "date" : ["integer", "decimal"].includes(field.field_type) ? "number" : "text"} placeholder={tr("إجابة المستخدم")} />
  }

  return <div dir={appDir()} className="tko space-y-4 p-1">
    <VoucherListHero title={tr("مصمم قوائم التحقق")} subtitle={tr("أنشئ حقول التحقق ورتبها بالسحب، ثم اربط القائمة بمسودة الطلبية.")} icon={ClipboardCheck} category={tr("الطلبيات")} actions={<>{selectedTemplateId && <Button variant="outline" onClick={resetDesigner}><Plus className="me-2 h-4 w-4" />{tr("قائمة جديدة")}</Button>}<Button className="!border-primary !bg-primary !text-white" onClick={save} disabled={isSaving}><Save className="me-2 h-4 w-4" />{isSaving ? tr("جاري الحفظ...") : selectedTemplateId ? tr("حفظ التعديلات") : tr("حفظ القائمة")}</Button></>} />
    {message && <div role="alert" className={`tko-ask text-sm font-bold ${messageType === "success" ? "tko-ok" : "is-late tko-late"}`}>{message}</div>}
    <div className="grid min-w-0 items-start gap-3 lg:grid-cols-2 2xl:grid-cols-[280px_minmax(0,1fr)_minmax(320px,.75fr)]">
      <section className="tko-panel order-2 min-w-0 px-4 py-3 2xl:sticky 2xl:top-4 2xl:order-1">
        <h2 className="tko-rule">{tr("القوائم المحفوظة")}</h2>
        <div className="flex max-h-[50vh] flex-col gap-2 overflow-y-auto pt-2.5 2xl:max-h-[70vh]">
          {!templates.length && <p className="tko-note py-3">{tr("لا توجد قوائم محفوظة")}</p>}
          {templates.map((template) => {
            const picked = selectedTemplateId === Number(template.id)
            return (
              <button type="button" key={template.id} aria-pressed={picked} onClick={() => editTemplate(template)} className={`tko-card ${picked ? "is-picked" : ""}`}>
                <b className="text-[15px]">{template.name}</b>
                {template.description && <span className="tko-note line-clamp-2">{template.description}</span>}
                <span className="tko-note">{tr("الحقول")}: {template.fields.length}</span>
              </button>
            )
          })}
        </div>
      </section>

      <div className="order-1 min-w-0 space-y-3 lg:col-span-2 2xl:order-2 2xl:col-span-1">
        <section className="tko-panel flex flex-col gap-3 px-4 py-3">
          <h2 className="tko-rule">{tr("بيانات القائمة")}</h2>
          <label className="tko-field">
            <span className="tko-label">{tr("اسم قائمة التحقق *")}</span>
            <Input className="h-9" value={name} onChange={(event) => setName(event.target.value)} />
          </label>
          <label className="tko-field">
            <span className="tko-label">{tr("الوصف والتعليمات")}</span>
            <Textarea rows={3} value={description} onChange={(event) => setDescription(event.target.value)} />
          </label>
        </section>
        <section className="tko-panel flex min-w-0 flex-col gap-2.5 px-4 py-3">
          <div className="tko-rule tko-head">
            <h2>{tr("الحقول (")}{fields.length})</h2>
            <Button size="sm" variant="outline" onClick={addField}><Plus className="me-2 h-4 w-4" />{tr("إضافة حقل")}</Button>
          </div>
          {!fields.length && <button type="button" onClick={addField} className="tko-empty hover:border-primary hover:text-primary">{tr("ابدأ بإضافة أول حقل")}</button>}
          {fields.map((field, index) => (
            <div key={index} draggable onDragStart={() => setDragIndex(index)} onDragEnd={() => setDragIndex(null)} onDragOver={(event) => event.preventDefault()} onDrop={() => moveField(index)} className={`tko-step ${dragIndex === index ? "opacity-50" : ""}`}>
              <div className="grid min-w-0 grid-cols-[22px_minmax(0,1fr)_36px] items-end gap-x-3 gap-y-2.5 md:grid-cols-[22px_minmax(0,1fr)_minmax(130px,.65fr)_36px]">
                <span className="row-span-2 cursor-grab self-center text-muted-foreground" title={tr("اسحب لتغيير الترتيب")}><GripVertical className="h-5 w-5" /></span>
                <label className="tko-field">
                  <span className="tko-label">{tr("عنوان الحقل *")}</span>
                  <Input className="h-9" value={field.label} onChange={(event) => updateField(index, { label: event.target.value })} placeholder={tr("الحقل {0}", index + 1)} />
                </label>
                <label className="tko-field col-start-2 md:col-start-3 md:row-start-1">
                  <span className="tko-label">{tr("نوع الإجابة")}</span>
                  <select className="tko-select" value={field.field_type} onChange={(event) => updateField(index, { field_type: event.target.value })}>{FIELD_TYPES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
                </label>
                <label className="tko-field col-start-2 md:row-start-2">
                  <span className="tko-label">{tr("أقصى طول")}</span>
                  <Input className="h-9" type="number" min="1" value={field.max_length} disabled={!["text", "textarea"].includes(field.field_type)} onChange={(event) => updateField(index, { max_length: event.target.value })} />
                </label>
                <label className="tko-check col-start-2 min-h-9 md:col-start-3 md:row-start-2">
                  <input type="checkbox" className="h-4 w-4 accent-[var(--primary)]" checked={field.is_required} onChange={(event) => updateField(index, { is_required: event.target.checked })} />{tr("إلزامي")}
                </label>
                <Button size="icon" variant="ghost" aria-label={tr("حذف")} className="tko-late col-start-3 row-start-1 h-9 w-9 md:col-start-4" onClick={() => setFields((current) => current.filter((_, i) => i !== index))}><Trash2 className="h-4 w-4" /></Button>
              </div>
            </div>
          ))}
        </section>
      </div>

      <section className="tko-panel order-3 min-w-0 px-4 py-3 2xl:sticky 2xl:top-4">
        <h2 className="tko-rule">{tr("معاينة النموذج")}</h2>
        <h3 className="tko-heading mt-3 break-words">{name || tr("اسم قائمة التحقق")}</h3>
        <p className="tko-note mb-4 break-words">{description || tr("سيظهر وصف القائمة هنا.")}</p>
        <div className="space-y-3">
          {fields.filter((field) => field.label.trim()).map((field, index) => (
            <div key={index} className="min-w-0">
              <div className="tko-label mb-1 break-words">{field.label}{field.is_required && <span className="tko-late"> *</span>}</div>
              {previewControl(field)}
              {field.max_length && ["text", "textarea"].includes(field.field_type) && <p className="tko-note">{tr("الحد الأقصى ")}{field.max_length}{tr(" حرفاً")}</p>}
            </div>
          ))}
        </div>
        {fields.every((field) => !field.label.trim()) && <div className="tko-empty">{tr("أضف حقولاً لمعاينة النموذج")}</div>}
      </section>
    </div>
  </div>
}

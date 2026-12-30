"use client"

import { tr, appDir } from "@/lib/i18n"
import { Check, ChevronLeft, ChevronRight, Copy, FileText, Plus, Printer, Save, Trash2 } from "lucide-react"
import { UniversalToolbar } from "@/components/ui/universal-toolbar"
import type { ThemeSettings } from "@/contexts/theme-context"

type ToolbarStyle = ThemeSettings["toolbar_style"]

// المعرّفات محفوظة في theme_settings.toolbar_style — تغيير الاسم والشكل فقط، لا المعرّف
const templates: { id: ToolbarStyle; name: string; description: string }[] = [
  { id: "modern", name: tr("عصري"), description: tr("سطح أبيض هادئ: حفظ أخضر وتنقل واضح (الافتراضي)") },
  { id: "gradient", name: tr("قوي"), description: tr("شريط داكن بلون النظام، وزر الحفظ أبيض بارز") },
  { id: "compact", name: tr("مدمج"), description: tr("سطر واحد بأيقونات ملونة، يترك أكبر مساحة للسند") },
  { id: "classic", name: tr("كلاسيكي"), description: tr("أيقونات كبيرة ملونة وتحتها الاسم، مثل برامج المكتب") },
]

const tools = [
  { key: "print", icon: Printer, label: tr("طباعة") },
  { key: "clone", icon: Copy, label: tr("نسخ") },
  { key: "report", icon: FileText, label: tr("استعلام") },
  { key: "delete", icon: Trash2, label: tr("حذف") },
]

/** صورة مصغّرة للشريط بنفس ألوان وترتيب القالب الحقيقي (universal-toolbar.css) */
function TemplateThumb({ id }: { id: ToolbarStyle }) {
  return (
    <span className="toolbar-thumb" data-thumb={id} aria-hidden>
      <span className="toolbar-thumb-new"><Plus /><i>{tr("جديد")}</i></span>
      <span className="toolbar-thumb-save"><Save /><i>{tr("حفظ")}</i></span>
      <span className="toolbar-thumb-nav"><ChevronRight /><b dir="ltr">3 / 8</b><ChevronLeft /></span>
      <span className="toolbar-thumb-tools">
        {tools.map(({ key, icon: Icon, label }) => <span key={key} data-tool={key}><Icon /><i>{label}</i></span>)}
      </span>
    </span>
  )
}

const noop = () => {}

export function ToolbarTemplatePicker({ value, onChange }: { value: ToolbarStyle; onChange: (value: ToolbarStyle) => void }) {
  return (
    <div className="space-y-5" dir={appDir()}>
      <div className="grid gap-4 sm:grid-cols-2 2xl:grid-cols-4">
        {templates.map((template) => {
          const selected = (value || "modern") === template.id
          return (
            <button
              key={template.id}
              type="button"
              aria-pressed={selected}
              onClick={() => onChange(template.id)}
              className={`flex min-w-0 flex-col rounded-xl border-2 p-3 text-start transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 ${selected ? "border-primary bg-primary/5" : "border-border bg-card hover:border-primary/40"}`}
            >
              <span className="mb-3 flex h-[76px] w-full items-center"><TemplateThumb id={template.id} /></span>
              <span className="flex items-center gap-2 font-bold text-foreground">
                {template.name}
                {selected && <span className="flex h-5 w-5 items-center justify-center rounded-full bg-primary text-primary-foreground"><Check className="h-3.5 w-3.5" /></span>}
              </span>
              <span className="mt-1 text-xs leading-5 text-muted-foreground">{template.description}</span>
            </button>
          )
        })}
      </div>
      <div className="space-y-2">
        <div className="font-bold text-foreground">{tr("معاينة حية")}</div>
        <div className="text-xs text-muted-foreground">{tr("مرّر على الأزرار أو صغّر النافذة لترى الشريط كما سيظهر في السندات")}</div>
        <UniversalToolbar
          disableHotkeys currentRecord={3} totalRecords={8}
          onFirst={noop} onPrevious={noop} onNext={noop} onLast={noop} onNew={noop} onSave={noop}
          onPrint={noop} onWhatsApp={noop} onClone={noop} onReport={noop} onExportExcel={noop} onDelete={noop}
        />
      </div>
    </div>
  )
}

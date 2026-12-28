"use client"

import { tr } from "@/lib/i18n"
import { arabicIncludes } from "@/lib/arabic-search"
import { useEffect, useMemo, useState } from "react"
import { Columns3 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import type { ReportGridColumn } from "@/components/reports/report-grid"

// اختيار أعمدة شاشات الاستعلام (أعمدة كثيرة): الأساسية ظاهرة والباقي يُضاف من زر «الأعمدة»، والاختيار يُحفظ على هذا الجهاز.
export type InquiryColumn = ReportGridColumn & { group: string; optional?: boolean }

const storageKey = (report: string) => `inquiry-columns:${report}`

export function useInquiryColumns(report: string, columns: InquiryColumn[]) {
  // ما غيّره المستخدم فقط ⇐ أعمدة جديدة لاحقاً تأخذ ظهورها الافتراضي
  const [changed, setChanged] = useState<Record<string, boolean>>({})
  const [query, setQuery] = useState("")
  useEffect(() => {
    try { setChanged(JSON.parse(localStorage.getItem(storageKey(report)) || "{}") || {}) } catch { setChanged({}) }
  }, [report])
  const save = (next: Record<string, boolean>) => {
    setChanged(next)
    try { localStorage.setItem(storageKey(report), JSON.stringify(next)) } catch {}
  }
  const isShown = (column: InquiryColumn) => changed[column.key] ?? !column.optional
  const visible = useMemo(() => columns.filter(isShown), [columns, changed]) // eslint-disable-line react-hooks/exhaustive-deps
  const setMany = (list: InquiryColumn[], shown: boolean) => save({ ...changed, ...Object.fromEntries(list.map((column) => [column.key, shown])) })
  const groups = useMemo(() => [...new Set(columns.map((column) => column.group))], [columns])
  const matching = columns.filter((column) => arabicIncludes(column.label, query))

  const picker = (
    <Popover>
      <PopoverTrigger asChild>
        <Button type="button" variant="outline"><Columns3 className="me-2 h-4 w-4" />{tr("الأعمدة")} ({visible.length}/{columns.length})</Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[min(42rem,calc(100vw-1.5rem))] p-3">
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={tr("بحث عن عمود...")} className="min-w-40 flex-1" />
          <Button type="button" variant="outline" size="sm" onClick={() => setMany(matching, true)}>{tr("إظهار الكل")}</Button>
          <Button type="button" variant="outline" size="sm" onClick={() => save({})}>{tr("الافتراضي")}</Button>
        </div>
        <div className="max-h-[max(12rem,min(26rem,calc(var(--radix-popover-content-available-height)-5rem)))] space-y-3 overflow-y-auto">
          {groups.map((group) => {
            const list = matching.filter((column) => column.group === group)
            return list.length > 0 && <div key={group}>
              <p className="mb-1 border-b pb-1 text-sm font-bold">{group}</p>
              <div className="grid gap-x-3 sm:grid-cols-2 lg:grid-cols-3">
                {list.map((column) => <label key={column.key} className="flex cursor-pointer items-center gap-2 py-1 text-sm">
                  <Checkbox checked={isShown(column)} onCheckedChange={(value) => setMany([column], value === true)} />{column.label}
                </label>)}
              </div>
            </div>
          })}
        </div>
      </PopoverContent>
    </Popover>
  )
  return { visible, picker }
}

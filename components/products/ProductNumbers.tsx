"use client";

import { tr, appDir } from "@/lib/i18n"
import * as React from "react";
import { Barcode, Hash, Loader2, Plus, Trash2 } from "lucide-react";
import { SoftPopupHeader, softPopup } from "@/components/ui/soft-popup";

interface ProductNumbersProps {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    title: string;
    numbers: string[];
    onUpdateNumbers: (newNumbers: string[]) => void;
    // 1 = الرقم الأصلي، 2 = رقم المصنع (يطابق عمود product_numbers.type في app/api/inventory/
    // products/route.ts) — يُستخدَم لفحص التكرار مع أصناف أخرى عبر check-number.
    // بلا numberType (نافذة الباركودات) لا يُفحص التكرار مع الأصناف الأخرى عبر check-number
    numberType?: 1 | 2;
    excludeProductId?: number;
    currentProductName: string;
    onDuplicateError?: (message: string) => void;
    /** فحص إضافي قبل قبول القيمة (مثل باركود الميزان، أو باركود مستخدم في وحدة أخرى) — يعيد رسالة الخطأ أو "" */
    validate?: (value: string) => string;
    /** نص فرعي تحت العنوان (افتراضياً اسم الصنف · يمكن إضافة أكثر من رقم) */
    subtitle?: string;
}

// نافذة أرقام الصنف (الرقم الأصلي/رقم المصنع): سطر إضافة سريع بالأعلى (Enter) + قائمة أرقام قابلة للتعديل والحذف.
// كل رقم يُفحص للتكرار داخل الصنف ومع الأصناف الأخرى (/api/inventory/products/check-number) قبل قبوله.
export default function ProductNumbers({
    open,
    onOpenChange,
    title,
    numbers,
    onUpdateNumbers,
    numberType,
    excludeProductId,
    currentProductName,
    onDuplicateError = () => undefined,
    validate,
    subtitle,
}: ProductNumbersProps) {
    const [rows, setRows] = React.useState<string[]>([]);
    const [draft, setDraft] = React.useState("");
    const [checking, setChecking] = React.useState(false);
    const [error, setError] = React.useState("");
    const draftRef = React.useRef<HTMLInputElement>(null);

    React.useEffect(() => { setRows(numbers.filter((value) => value !== undefined)); }, [numbers]);
    React.useEffect(() => {
        if (!open) return;
        setDraft(""); setError("");
        requestAnimationFrame(() => draftRef.current?.focus());
        const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onOpenChange(false); };
        document.addEventListener("keydown", onKey);
        return () => document.removeEventListener("keydown", onKey);
    }, [open, onOpenChange]);

    const commit = (next: string[]) => { setRows(next); onUpdateNumbers(next); };

    // يتحقق من عدم تكرار الرقم مع سطر آخر لنفس الصنف أو مع صنف آخر — يعيد رسالة الخطأ أو "" إن كان صالحاً
    const duplicateMessage = async (value: string, ignoreIndex: number, list: string[]) => {
        const trimmed = value.trim();
        if (!trimmed) return "";
        const invalid = validate?.(trimmed);
        if (invalid) return invalid;
        if (list.some((row, index) => index !== ignoreIndex && row.trim().toLowerCase() === trimmed.toLowerCase())) {
            return tr("{0} مكرر مع صنف - {1}", title, currentProductName || "هذا الصنف");
        }
        if (!numberType) return "";
        try {
            const response = await fetch(`/api/inventory/products/check-number?type=${numberType}&number=${encodeURIComponent(trimmed)}&exclude_id=${excludeProductId || 0}`);
            if (response.ok) {
                const data = await response.json();
                if (data?.duplicate) return tr("{0} مكرر مع صنف - {1}", title, data.product_name);
            }
        } catch (reason) {
            console.error("Failed to check product number duplicate", reason);
        }
        return "";
    };

    const add = async () => {
        const value = draft.trim();
        if (!value || checking) return;
        setChecking(true); setError("");
        const message = await duplicateMessage(value, -1, rows);
        setChecking(false);
        if (message) { setError(message); onDuplicateError(message); return; }
        commit([...rows, value]);
        setDraft("");
        requestAnimationFrame(() => draftRef.current?.focus());
    };

    const editRow = (index: number, value: string) => setRows((current) => current.map((row, i) => (i === index ? value : row)));
    const validateRow = async (index: number) => {
        const message = await duplicateMessage(rows[index] || "", index, rows);
        if (message) {
            setError(message); onDuplicateError(message);
            // يُفرَّغ الرقم المكرر بدل حفظ قيمة غير صالحة
            commit(rows.map((row, i) => (i === index ? "" : row)));
            return;
        }
        setError("");
        commit(rows);
    };
    const remove = (index: number) => commit(rows.filter((_, i) => i !== index));

    if (!open) return null;

    // تصميم النوافذ الصغيرة الموحّد (components/ui/soft-popup.tsx)
    const isBarcode = /باركود/.test(title);
    const count = rows.filter((row) => row.trim()).length;
    return (
        <div data-ui-free="" className={`z-[3001] ${softPopup.overlay}`} dir={appDir()} onMouseDown={(event) => { if (event.target === event.currentTarget) onOpenChange(false); }}>
            <div role="dialog" aria-modal="true" aria-label={title} className={`max-h-[90dvh] max-w-[460px] rounded-b-none sm:rounded-b-[28px] ${softPopup.card}`}>
                <SoftPopupHeader icon={isBarcode ? <Barcode /> : <Hash />} title={title} subtitle={subtitle ?? tr("{0} · يمكن إضافة أكثر من رقم", currentProductName || "صنف جديد")} onClose={() => onOpenChange(false)} />

                <div className="space-y-2">
                    <div className="flex gap-2">
                        <label className={`${softPopup.field} flex-1`}>
                            <input
                                ref={draftRef}
                                dir="ltr"
                                value={draft}
                                onChange={(event) => { setDraft(event.target.value); if (error) setError(""); }}
                                onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); void add(); } }}
                                placeholder={tr("أدخل {0} ثم Enter", title)}
                                className={`${softPopup.input} text-start`}
                            />
                        </label>
                        <button type="button" onClick={() => void add()} disabled={!draft.trim() || checking} className={softPopup.softButton}>
                            {checking ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}{tr("إضافة")}
                        </button>
                    </div>
                    {error && <p role="alert" className="rounded-2xl bg-rose-50 px-3.5 py-2 text-xs font-semibold text-rose-700">{error}</p>}
                </div>

                <div className="-mx-1 min-h-[120px] flex-1 overflow-y-auto px-1">
                    {rows.length === 0 ? (
                        <div className="flex h-full min-h-[120px] flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-slate-200 text-sm text-slate-400">
                            {isBarcode ? <Barcode className="h-8 w-8 text-slate-300" /> : <Hash className="h-8 w-8 text-slate-300" />}{tr("لا توجد أرقام بعد — أضف الرقم من الحقل أعلاه")}
                        </div>
                    ) : (
                        <ul className="space-y-1.5">
                            {rows.map((value, index) => (
                                <li key={index} className="flex items-center gap-2 rounded-2xl bg-[#f8fafc] p-1.5 pe-2">
                                    <span className="grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-emerald-50 text-xs font-bold text-emerald-700">{index + 1}</span>
                                    <input
                                        dir="ltr"
                                        value={value}
                                        onChange={(event) => editRow(index, event.target.value)}
                                        onBlur={() => void validateRow(index)}
                                        onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); (event.target as HTMLInputElement).blur(); } }}
                                        className="h-9 w-0 min-w-0 flex-1 rounded-xl border-2 border-transparent bg-transparent px-2 text-start font-mono text-[15px] outline-none focus:border-emerald-300 focus:bg-white"
                                    />
                                    <button type="button" aria-label={tr("حذف {0}", value)} onClick={() => remove(index)} className="grid h-8 w-8 shrink-0 place-items-center rounded-xl text-rose-500 hover:bg-rose-50 hover:text-rose-700"><Trash2 className="h-4 w-4" /></button>
                                </li>
                            ))}
                        </ul>
                    )}
                </div>

                <p className="text-center text-xs text-slate-500">{count}{tr(" رقم · تُحفظ مع الصنف عند حفظه")}</p>
                <button type="button" onClick={() => onOpenChange(false)} className={softPopup.primary}>{tr("تم")}</button>
            </div>
        </div>
    );
}

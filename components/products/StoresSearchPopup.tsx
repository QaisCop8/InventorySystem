"use client";

import { tr, appDir } from "@/lib/i18n"
import { useState, useRef, useEffect, useMemo } from "react";
import { Check, Plus, Search, Warehouse as WarehouseIcon } from "lucide-react";
import { arabicWordsMatch } from "@/lib/arabic-search";
import { SoftPopupHeader, softPopup } from "@/components/ui/soft-popup";

interface Store {
    id: number;
    warehouse_name: string;
    code: string;
}

interface StoresSearchPopupProps {
    visible: boolean;
    onClose: () => void;
    onSelect: (store: Store) => void;
    stores: Store[];
}

// اختيار المستودع — تصميم النوافذ الصغيرة الموحّد (components/ui/soft-popup.tsx): بحث + قائمة، الأسهم تنقل التحديد،
// Enter يختار، النقر مرتين يختار، Esc يغلق. العودة من تبويب «إضافة مستودع» تعيد تحميل القائمة.
const StoresSearchPopup: React.FC<StoresSearchPopupProps> = ({
    visible,
    onClose,
    onSelect,
    stores,
}) => {
    const [selectedStore, setSelectedStore] = useState<Store | null>(null);
    const [availableStores, setAvailableStores] = useState<Store[]>(stores || []);
    const [query, setQuery] = useState("");
    const listRef = useRef<HTMLDivElement | null>(null);

    useEffect(() => { setAvailableStores(stores || []); }, [stores]);

    useEffect(() => {
        if (!visible) return;
        const refreshAfterReturn = async () => {
            try {
                const response = await fetch("/api/warehouses", { cache: "no-store" });
                if (!response.ok) return;
                const data = await response.json();
                const nextStores = Array.isArray(data) ? data : (data?.warehouses || []);
                if (nextStores.length) setAvailableStores(nextStores);
            } catch { /* keep the caller-provided list */ }
        };
        window.addEventListener("focus", refreshAfterReturn);
        return () => window.removeEventListener("focus", refreshAfterReturn);
    }, [visible]);

    const filtered = useMemo(() => {
        if (!query.trim()) return availableStores;
        return availableStores.filter((store) => arabicWordsMatch(`${store.warehouse_name} ${store.code ?? ""} ${store.id}`, query));
    }, [availableStores, query]);

    // عند الفتح: أول مستودع محدد وبحث فارغ
    useEffect(() => {
        if (!visible) return;
        setQuery("");
        setSelectedStore(availableStores?.[0] ?? null);
    }, [visible]); // eslint-disable-line react-hooks/exhaustive-deps

    // البحث يغيّر القائمة ⇐ يبقى التحديد ضمن النتائج
    useEffect(() => {
        if (!visible) return;
        if (!filtered.some((store) => store.id === selectedStore?.id)) setSelectedStore(filtered[0] ?? null);
    }, [filtered]); // eslint-disable-line react-hooks/exhaustive-deps

    const choose = (store: Store | null) => {
        if (!store) return;
        onSelect(store);
        onClose();
    };

    useEffect(() => {
        if (!visible) return;
        const handleKeyDown = (e: KeyboardEvent) => {
            if (e.key === "Escape") { e.preventDefault(); onClose(); return; }
            if (!filtered.length) return;
            const index = Math.max(0, filtered.findIndex((store) => store.id === selectedStore?.id));
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                const next = filtered[(index + (e.key === "ArrowDown" ? 1 : -1) + filtered.length) % filtered.length];
                setSelectedStore(next);
                listRef.current?.querySelector<HTMLElement>(`[data-store-id="${next.id}"]`)?.scrollIntoView({ block: "nearest" });
            } else if (e.key === "Enter") {
                e.preventDefault();
                e.stopPropagation();
                choose(selectedStore || filtered[0]);
            }
        };
        window.addEventListener("keydown", handleKeyDown, true);
        return () => window.removeEventListener("keydown", handleKeyDown, true);
    }); // eslint-disable-line react-hooks/exhaustive-deps

    if (!visible) return null;
    return (
        <div data-search-popup="" data-ui-free="" className={`z-[100] ${softPopup.overlay}`} dir={appDir()} onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
            <div role="dialog" aria-modal="true" aria-label={tr("اختيار المستودع")} className={`max-h-[90dvh] max-w-[460px] rounded-b-none sm:rounded-b-[28px] ${softPopup.card}`}>
                <SoftPopupHeader icon={<WarehouseIcon />} title={tr("اختيار المستودع")} subtitle={tr("حدد المستودع ثم اضغط موافق أو انقر مرتين")} onClose={onClose} />

                <div className="flex gap-2">
                    <label className={`${softPopup.field} flex-1`}>
                        <Search className="h-[18px] w-[18px] shrink-0 text-slate-400" />
                        <input autoFocus className={softPopup.input} placeholder={tr("بحث...")} value={query} onChange={(e) => setQuery(e.target.value)} />
                    </label>
                    <button type="button" className={softPopup.softButton} onClick={() => window.open("/admin/definitions?section=warehouses&new=1", "_blank", "noopener,noreferrer")}>
                        <Plus className="h-4 w-4" />{tr("إضافة")}
                    </button>
                </div>

                <div ref={listRef} className="-mx-1 flex min-h-[110px] flex-1 flex-col gap-1.5 overflow-y-auto px-1">
                    {filtered.length === 0 ? (
                        <div className="flex min-h-[110px] items-center justify-center rounded-2xl border-2 border-dashed border-slate-200 px-5 text-center text-sm text-slate-400">
                            {availableStores.length ? tr("لا توجد نتائج") : tr("لا توجد مستودعات متاحة")}
                        </div>
                    ) : filtered.map((store) => {
                        const isSelected = selectedStore?.id === store.id;
                        return (
                            <button
                                key={store.id}
                                data-store-id={store.id}
                                type="button"
                                aria-pressed={isSelected}
                                onClick={() => setSelectedStore(store)}
                                onDoubleClick={() => choose(store)}
                                className={isSelected ? softPopup.itemSelected : softPopup.item}
                            >
                                <span className={`grid h-8 min-w-8 shrink-0 place-items-center rounded-xl px-1.5 text-xs font-bold tabular-nums ${isSelected ? "bg-emerald-600 text-white" : "bg-white text-slate-500 ring-1 ring-slate-200"}`} dir="ltr">{store.code || store.id}</span>
                                <span className="min-w-0 flex-1 truncate">{store.warehouse_name}</span>
                                {isSelected && <Check className="h-5 w-5 shrink-0 text-emerald-600" />}
                            </button>
                        );
                    })}
                </div>

                <div className="flex gap-2.5">
                    <button type="button" className={softPopup.primary} disabled={!selectedStore} onClick={() => choose(selectedStore)}>{tr("موافق")}</button>
                    <button type="button" className={softPopup.secondary} onClick={onClose}>{tr("إلغاء")}</button>
                </div>
            </div>
        </div>
    );
};

export default StoresSearchPopup;

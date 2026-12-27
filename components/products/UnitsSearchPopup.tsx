import { tr, appDir } from "@/lib/i18n"
import { useState, useRef, useEffect } from "react";
import { Check, Package, Plus } from "lucide-react";
import { SoftPopupHeader, softPopup } from "@/components/ui/soft-popup";
interface Unit {
  unit_id: number;
  unit_name: string;
  price: number;
  barcode: string;
  to_main_qnty: number;
}

interface Product {
  name: string;
  id?: number | null;
}

interface UnitsSearchPopupProps {
  visible: boolean;
  onClose: () => void;
  onSelect: (selection: { product: Product; selected_unit: Unit }) => void;
  units?: Unit[];
  product: Product;
  priceCategoryId?: number;
}

const UnitsSearchPopup: React.FC<UnitsSearchPopupProps> = ({
  visible,
  onClose,
  onSelect,
  units,
  product,
  priceCategoryId = 0,
}) => {
  const [selectedUnit, setSelectedUnit] = useState<Unit | null>(null);
  const [resolvedUnits, setResolvedUnits] = useState<Unit[]>([]);
  const [refreshVersion, setRefreshVersion] = useState(0);
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!visible) return;

    const sourceUnits = Array.isArray(units) && units.length > 0 ? units : [];
    if (sourceUnits.length > 0 && refreshVersion === 0) {
      setResolvedUnits(sourceUnits);
      setSelectedUnit(sourceUnits[0] ?? null);
      return;
    }
    if (!product?.id) {
      setResolvedUnits([]);
      setSelectedUnit(null);
      return;
    }

    let isActive = true;
    const loadUnits = async () => {
      try {
        const categoryId = Number.isFinite(priceCategoryId) ? Number(priceCategoryId) : 0;
        const response = await fetch(`/api/products/${product.id}/units?price_category_id=${categoryId}`);
        console.log("response ", response)
        if (!response.ok) {
          throw new Error("Failed to load units");
        }
        const data = await response.json();
        if (!isActive) return;
        const nextUnits = Array.isArray(data)
          ? data.map((u: any) => ({
              unit_id: Number(u.unit_id ?? u.id ?? 0),
              unit_name: String(u.unit_name ?? ""),
              price: Number(u.price ?? 0),
              barcode: String(u.barcode ?? ""),
              to_main_qnty: Number(u.to_main_qnty ?? 1),
            }))
          : [];

        setResolvedUnits(nextUnits);
        setSelectedUnit(nextUnits[0] ?? null);
      } catch (error) {
        if (!isActive) return;
        setResolvedUnits([]);
        setSelectedUnit(null);
      }
    };

    void loadUnits();

    return () => {
      isActive = false;
    };
  }, [visible, product?.id, units, priceCategoryId, refreshVersion]);

  useEffect(() => {
    if (!visible) return;
    const refreshAfterReturn = () => setRefreshVersion((value) => value + 1);
    window.addEventListener("focus", refreshAfterReturn);
    return () => window.removeEventListener("focus", refreshAfterReturn);
  }, [visible]);

  const gridUnits = resolvedUnits.length > 0 ? resolvedUnits : (Array.isArray(units) ? units : []);
  const choose = (unit: Unit | null) => {
    if (!unit) return;
    onSelect({ product, selected_unit: unit });
    onClose();
  };

  // لوحة المفاتيح: Esc إغلاق، الأسهم تنقل التحديد، Enter يختار (بديل تنقّل الشبكة السابقة)
  useEffect(() => {
    if (!visible) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); onClose(); return; }
      if (!gridUnits.length) return;
      const index = Math.max(0, gridUnits.findIndex((unit) => unit.unit_id === selectedUnit?.unit_id));
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const next = gridUnits[(index + (e.key === "ArrowDown" ? 1 : -1) + gridUnits.length) % gridUnits.length];
        setSelectedUnit(next);
        listRef.current?.querySelector<HTMLElement>(`[data-unit-id="${next.unit_id}"]`)?.scrollIntoView({ block: "nearest" });
      } else if (e.key === "Enter") {
        e.preventDefault();
        choose(selectedUnit || gridUnits[0]);
      }
    };
    window.addEventListener("keydown", handleKeyDown, true);
    return () => window.removeEventListener("keydown", handleKeyDown, true);
  }); // eslint-disable-line react-hooks/exhaustive-deps

  if (!visible) return null;

  // تصميم النوافذ الصغيرة الموحّد (components/ui/soft-popup.tsx)
  return (
    <div data-search-popup="" data-ui-free="" className={`z-[100] ${softPopup.overlay}`} dir={appDir()} onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-label={tr("وحدات الصنف")} className={`max-h-[90dvh] max-w-[480px] rounded-b-none sm:rounded-b-[28px] ${softPopup.card}`}>
        <SoftPopupHeader icon={<Package />} title={tr("وحدات الصنف")} subtitle={<>{product.name ? <b className="font-semibold text-slate-700">{product.name}</b> : null}{product.name ? " · " : ""}{tr("اختر الوحدة أو انقر عليها مرتين")}</>} onClose={onClose} />

        <div ref={listRef} className="-mx-1 flex min-h-[120px] flex-1 flex-col gap-2 overflow-y-auto px-1">
          {gridUnits.length === 0 ? (
            <div className="flex min-h-[120px] items-center justify-center rounded-2xl border-2 border-dashed border-slate-200 px-5 text-center text-sm text-slate-400">
              {tr("لا توجد وحدات لهذا الصنف")}
            </div>
          ) : gridUnits.map((unit) => {
            const isSelected = selectedUnit?.unit_id === unit.unit_id;
            return (
              <button
                key={unit.unit_id}
                data-unit-id={unit.unit_id}
                type="button"
                aria-pressed={isSelected}
                onClick={() => setSelectedUnit(unit)}
                onDoubleClick={() => choose(unit)}
                className={`${isSelected ? softPopup.itemSelected : softPopup.item} !py-3`}
              >
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="truncate">
                    {unit.unit_name}
                    {Number(unit.to_main_qnty) > 0 && Number(unit.to_main_qnty) !== 1 && <span className="ms-1.5 text-xs font-medium text-slate-500">= {Number(unit.to_main_qnty).toLocaleString("en-US")}</span>}
                  </span>
                  {(() => {
                    // الوحدة قد تحمل عدة باركودات مفصولة بفواصل ⇐ تُعرض كشارات صغيرة بدل نص مقصوص
                    const codes = String(unit.barcode || "").split(/[,،\s]+/).map((code) => code.trim()).filter(Boolean);
                    if (!codes.length) return <span className="text-xs font-normal text-slate-400">{tr("بلا باركود")}</span>;
                    return <span className="flex flex-wrap gap-1">{codes.map((code) => <span key={code} dir="ltr" className="rounded-md bg-white/80 px-1.5 py-0.5 font-mono text-[11px] font-normal text-slate-500 ring-1 ring-slate-200">{code}</span>)}</span>;
                  })()}
                </span>
                <span className="shrink-0 text-base font-bold tabular-nums text-slate-900" dir="ltr">{Number(unit.price || 0).toLocaleString("en-US")}</span>
                {isSelected && <Check className="h-5 w-5 shrink-0 text-emerald-600" />}
              </button>
            );
          })}
        </div>

        <button type="button" onClick={() => window.open("/admin/definitions?section=units&new=1", "_blank", "noopener,noreferrer")} className="inline-flex items-center justify-center gap-1.5 self-center text-sm font-bold text-emerald-700 hover:underline">
          <Plus className="h-4 w-4" />{tr("إضافة وحدة")}
        </button>

        <div className="flex gap-2.5">
          <button type="button" className={softPopup.primary} disabled={!selectedUnit} onClick={() => choose(selectedUnit)}>{tr("موافق")}</button>
          <button type="button" className={softPopup.secondary} onClick={onClose}>{tr("إلغاء")}</button>
        </div>
      </div>
    </div>
  );
};

export default UnitsSearchPopup;

"use client"

import { tr, appDir } from "@/lib/i18n"
import { showAlert } from "@/components/ui/confirm-host"
import type React from "react"
import { useState, useEffect, useMemo } from "react"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { SearchButton } from "@/components/search/search-button"
import MultiSelect from "../common/MultiSelect"
import { AlertTriangle, Download, Edit, Eye, Lock, RotateCcw, Search, X } from "lucide-react"
import { VoucherListHero } from "@/components/common/voucher-list-shell"
import { useAuth } from "@/components/auth/auth-context"
import { formatDateToBritish } from "@/lib/utils"
import { exportToExcel } from "@/lib/export-excel"
import ProductCodeInput from "../products/ProductCodeInput"
import ProductSearchPopup from "../products/ProductSearchPopup"
import Util from "../common/Util"

interface BatchMovement {
  id: number
  lot_id: number
  batch_number: string
  product_id: number
  product_name: string
  product_code: string
  transaction_type: string
  quantity: number
  reference_type?: string
  reference_id?: number
  unit_cost?: number
  reference_number?: string
  created_by?: string
  created_at: string
  order_number?: string
  customer_name?: string
  status?: string
  last_batch_date?: string
}

interface ProductLot {
  id: number
  product_id: number
  product_name: string
  product_code: string
  lot_number: string
  manufacturing_date?: string
  expiry_date?: string
  supplier_name?: string
  initial_quantity: number
  current_quantity: number
  reserved_quantity: number
  available_quantity: number
  unit_cost: number
  status: "new" | "in_use" | "finished" | "damaged"
  status_display: string
  expiry_status: "منتهي الصلاحية" | "قريب الانتهاء" | "صالح"
}

interface Product {
  id: number
  code: string
  name: string
  main_unit: string
}

const STATUS_FLOW = ['new', 'inUse', 'closed', 'damaged'] as const;
type StatusType = typeof STATUS_FLOW[number];
export function BatchMovements() {
  const { user } = useAuth()
  const [movements, setMovements] = useState<BatchMovement[]>([])
  const [lots, setLots] = useState<ProductLot[]>([])
  const [products, setProducts] = useState<Product[]>([])
  const [loading, setLoading] = useState(true)
  const [showDialog, setShowDialog] = useState(false)
  const [selectedLot, setSelectedLot] = useState<ProductLot | null>(null)
  const [activeTab, setActiveTab] = useState("movements")
  const [showItemSearch, setItemSearch] = useState(false)
  const [status, setStatus] = useState<StatusType>("new");
  // Form states
  const [formData, setFormData] = useState({
    lot_id: "",
    transaction_type: "0",
    quantity: 0,
    unit_cost: 0,
    reference_type: "",
    reference_id: "",
    notes: "",
    new_status: "" as ProductLot["status"] | "",
  })
  const year = new Date().getFullYear() - 1;
  // Filter states
  const [filters, setFilters] = useState({
    product_id: "",
    product_Name: "",
    lot_number: "",
    transaction_type: "0",
    date_from: `${year}-01-01`, // بداية العام الحالي
    date_to: new Date().toISOString().split("T")[0], // تاريخ اليوم
    status: "",
  })
  const PAGE_SIZE = 10;
  const [currentPage, setCurrentPage] = useState(1);
  const totalPages = Math.ceil(movements.length / PAGE_SIZE);
  const paginatedData = useMemo(() => {
    const start = (currentPage - 1) * PAGE_SIZE;
    return movements.slice(start, start + PAGE_SIZE);
  }, [movements, currentPage]);

  const getPages = (currentPage: number, totalPages: number) => {
    const delta = 1; // how many pages around current

    const range = [];

    for (
      let i = Math.max(2, currentPage - delta);
      i <= Math.min(totalPages - 1, currentPage + delta);
      i++
    ) {
      range.push(i);
    }

    if (currentPage - delta > 2) {
      range.unshift("...");
    }

    if (currentPage + delta < totalPages - 1) {
      range.push("...");
    }

    range.unshift(1);

    if (totalPages > 1) {
      range.push(totalPages);
    }

    return range;
  };
  const pages = getPages(currentPage, totalPages);
  const handlePageChange = (page: number) => {
    if (page < 1 || page > totalPages) return;
    setCurrentPage(page);
  };
  useEffect(() => {
    fetchMovements()
  }, [])

  const fetchMovements = async () => {
    try {
      const params = new URLSearchParams()
      Object.entries(filters).forEach(([key, value]) => {
        if (value) params.append(key, value)
      })

      const response = await fetch(`/api/inventory/batch-movements?${params}`)
      if (response.ok) {
        const data = await response.json()
        setMovements(Array.isArray(data) ? data : [])
      } else {
        setMovements([])
      }
    } catch (error) {
      console.error("Error fetching batch movements:", error)
      setMovements([])
    } finally {
      setLoading(false)
    }
  }

  const fetchLots = async () => {
    try {
      const response = await fetch("/api/inventory/batch-lots")
      if (response.ok) {
        const data = await response.json()
        setLots(Array.isArray(data) ? data : [])
      } else {
        setLots([])
      }
    } catch (error) {
      console.error("Error fetching lots:", error)
      setLots([])
    }
  }

  const fetchProducts = async () => {
    try {
      const response = await fetch("/api/inventory/products")
      if (response.ok) {
        const data = await response.json()
        setProducts(Array.isArray(data) ? data : [])
      } else {
        setProducts([])
      }
    } catch (error) {
      console.error("Error fetching products:", error)
      setProducts([])
    }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()

    if (!formData.lot_id) {
      showAlert(tr("يرجى اختيار الدفعة"))
      return
    }



    try {
      const movementData = {
        ...formData,
        lot_id: Number.parseInt(formData.lot_id),
        created_by: user?.fullName || "مستخدم",
      }

      const response = await fetch("/api/inventory/batch-movements", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(movementData),
      })

      if (response.ok) {
        setShowDialog(false)
        resetForm()
        fetchMovements()
        fetchLots()
        showAlert(tr("تم إضافة حركة الدفعة بنجاح"))
      } else {
        const error = await response.json()
        throw new Error(error.error || tr("فشل في إضافة حركة الدفعة"))
      }
    } catch (error) {
      console.error("Error creating batch movement:", error)
      showAlert(error instanceof Error ? error.message : tr("حدث خطأ في إضافة حركة الدفعة"))
    }
  }

  const resetForm = () => {
    setFormData({
      lot_id: "",
      transaction_type: "0",
      quantity: 0,
      unit_cost: 0,
      reference_type: "",
      reference_id: "",
      notes: "",
      new_status: "",
    })
    setSelectedLot(null)
  }

  const handleLotSelect = (lotId: string) => {
    const lot = lots.find((l) => l.id === Number.parseInt(lotId))
    setSelectedLot(lot || null)
    setFormData((prev) => ({
      ...prev,
      lot_id: lotId,
      unit_cost: lot?.unit_cost || 0,
    }))
  }

  const handleProductSelect = (product: any) => {
    setFilters((prev) => ({
      ...prev,
      product_id: product.id?.toString() || "",
    }))
  }

  const movementState = (type: string) => {
    const config = {
      new: { tone: "is-muted", text: tr("جديد") },
      inUse: { tone: "is-wait", text: tr("قيد الإستخدام") },
      closed: { tone: "", text: tr("مغلق") },
      damaged: { tone: "is-late", text: tr("تالف") },
    }
    return config[type as keyof typeof config] || config.inUse
  }

  /** كل نتائج البحث (لا الصفحة الظاهرة فقط) بنفس أعمدة الجدول، والمورد لمن يملك صلاحيته فقط. */
  const exportMovements = async () => {
    try {
      const dateTime = (value?: string) => value ? new Date(value).toLocaleString("en-GB", { dateStyle: "short", timeStyle: "short" }) : ""
      await exportToExcel(`${tr("سجل حركات الأرقام التشغيلية")} ${filters.date_from} - ${filters.date_to}`, [
        { label: tr("التاريخ"), value: (row: BatchMovement) => formatDateToBritish(row.created_at) },
        { label: tr("رقم الصنف"), value: (row) => row.product_code },
        { label: tr("الصنف"), value: (row) => row.product_name, width: 34 },
        { label: tr("الكمية"), value: (row) => Number(row.quantity || 0) },
        { label: tr("الرقم التشغيلي"), value: (row) => row.batch_number },
        { label: tr("الحالة"), value: (row) => movementState(String(row.status)).text },
        { label: tr("رقم الحركة"), value: (row) => row.order_number },
        ...(Util.checkUserAccess(11) ? [{ label: tr("المورد"), value: (row: BatchMovement) => row.customer_name, width: 28 }] : []),
        { label: tr("السند اليدوي"), value: (row) => row.reference_number },
        { label: tr("تاريخ اخر حركة"), value: (row) => dateTime(row.last_batch_date), width: 20 },
      ], movements)
    } catch (error) {
      console.error("Error exporting batch movements:", error)
      showAlert(tr("تعذر تصدير الملف"))
    }
  }

  const getMovementBadge = (type: string) => {
    const { tone, text } = movementState(type)
    return <span className={`file-state ${tone}`}>{text}</span>
  }

  const getStatusBadge = (status: string) => {
    const config = {
      new: { tone: "is-muted", text: tr("جديد") },
      in_use: { tone: "is-wait", text: tr("قيد الاستخدام") },
      finished: { tone: "", text: tr("منتهي") },
      damaged: { tone: "is-late", text: tr("تالف") },
    }
    const { tone, text } = config[status as keyof typeof config] || config.new
    return <span className={`file-state ${tone}`}>{text}</span>
  }

  const getExpiryBadge = (status: string) => {
    const config = {
      "منتهي الصلاحية": { tone: "is-late", text: tr("منتهي الصلاحية") },
      "قريب الانتهاء": { tone: "is-wait", text: tr("قريب الانتهاء") },
      صالح: { tone: "", text: tr("صالح") },
    }
    const { tone, text } = config[status as keyof typeof config] || config["صالح"]
    return <span className={`file-state ${tone}`}>{text}</span>
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary"></div>
      </div>
    )
  }
  const getStatusName = (status: any) => {
  switch (status) {
    case 1: return "new";
    case 2: return "inUse";
    case 3: return "closed";
    case 4: return "damaged";
    default: return "";
  }
};
  async function updateBatchStatus(batchId: number, statusId: number) {

    await fetch(`/api/inventory/batch-movements/batch-status/${batchId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status_id: statusId, user_id: user?.id }),
    });
  }

  const handleStatusChange = async (id: number, newStatus: number) => {
    await updateBatchStatus(id, newStatus);

    setMovements(prev =>
      prev.map(item =>
        item.id === id
          ? { ...item, status: getStatusName(newStatus) }
          : item
      )
    );
  };
  const setRowStatus = async (batchId: number, newStatus: string) => {
    try {
      setMovements((prev) =>
        prev.map((row) =>
          row.id === batchId
            ? { ...row, status: newStatus }
            : row
        )
      );


    } catch (err) {
      console.error("Failed to update batch status:", err);
    }
  };



  const StatusButton = ({
    value,
    active,
    icon,
    onClick,
    tooltip,
    className = ''
  }: {
    value: StatusType;
    active: boolean;
    icon: React.ReactNode;
    onClick: () => void;
    tooltip?: string;
    className?: string;
  }) => (
    <Button
      variant={active ? 'default' : 'outline'}
      size="sm"
      className={`h-8 w-8 p-0 ${className}`}
      onClick={onClick}
      title={tooltip}
      aria-label={tooltip}
    >
      {icon}
    </Button>
  );

  return (
    <div className="space-y-6">
      <VoucherListHero title={tr("إدارة حركات الرقم التشغيلي - الباتش")} category={tr("ادارة الاصناف")} />
      <ProductSearchPopup
        visible={showItemSearch}
        onClose={() => setItemSearch(false)}
        onSelect={(selectedItems) => {
          if (!selectedItems || selectedItems.length === 0) return;

          const selected = selectedItems[0];

          console.log("Selected product:", selected);

          setFilters((prev) => ({
            ...prev,
            product_id: String(selected.id), // convert number to string
            product_Name: `${selected.product_name}`,

          }));

          setItemSearch(false);
        }}
        priceCategoryId={1}
        ShowSelect={false}
      />

      <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full">


        <TabsContent value="movements" className="space-y-4">
          <Card className="py-0 shadow-none">
            <CardContent className="p-4">
              <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-6 gap-4">
                <div className="space-y-1">
                  <Label>{tr("رقم الصنف")}</Label>

                  <div className="flex flex-row-reverse items-center gap-1.5">
                    <Button type="button" variant="outline" className="h-[var(--soft-field-h,40px)] w-9 shrink-0 p-0" title={tr("مسح")} aria-label={tr("مسح")} onClick={() => setFilters((prev) => ({
                      ...prev,
                      product_id: "",
                      product_Name: "",

                    }))}>
                      <X className="h-4 w-4" />
                    </Button>
                    <Button type="button" variant="outline" className="h-[var(--soft-field-h,40px)] w-9 shrink-0 p-0" title={tr("بحث")} aria-label={tr("بحث")} onClick={() => setItemSearch(true)}>
                      <Search className="h-4 w-4" />
                    </Button>

                    <Input
                      value={filters.product_Name ?? ""}
                      onKeyDown={(e) => {
                        // Allow Enter
                        if (e.key === "F10") {
                          setItemSearch(true)
                          return;
                        }
                      }
                      }
                      onChange={(e) =>
                        setFilters((prev) => ({ ...prev, product_id: e.target.value }))
                      }
                      className="min-w-0 flex-1 text-start"
                      dir={appDir()}
                      placeholder={""}
                      maxLength={8}
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <Label>{tr("الرقم التشغيلي")}</Label>
                  <Input
                    value={filters.lot_number}
                    onChange={(e) => setFilters((prev) => ({ ...prev, lot_number: e.target.value }))}
                    placeholder={tr("ابحث عن رقم تشغيلي...")}
                    maxLength={30}
                  />
                </div>

                <div className="space-y-1">
                  <Label>{tr("الحالة")}</Label>
                  <Select
                    value={String(filters.transaction_type) ?? "0"}
                    onValueChange={(value) => setFilters((prev) => ({ ...prev, transaction_type: value }))}
                  >
                    <SelectTrigger>
                      <SelectValue placeholder={tr("الكل")} />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="0">{tr("الكل")}</SelectItem>
                      <SelectItem value="1">{tr("جديد")}</SelectItem>
                      <SelectItem value="2">{tr("قيد الإستخدام")}</SelectItem>
                      <SelectItem value="3">{tr("مغلق")}</SelectItem>
                      <SelectItem value="4">{tr("تالف")}</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1">
                  <Label>{tr("من تاريخ")}</Label>
                  <Input
                    type="date"
                    value={filters.date_from}
                    onChange={(e) => setFilters((prev) => ({ ...prev, date_from: e.target.value }))}
                  />
                </div>

                <div className="space-y-1">
                  <Label>{tr("إلى تاريخ")}</Label>
                  <Input
                    type="date"
                    value={filters.date_to}
                    onChange={(e) => setFilters((prev) => ({ ...prev, date_to: e.target.value }))}
                  />
                </div>

                <div className="flex items-end">
                  <Button onClick={fetchMovements} className="w-full">
                    <Search className="me-2 h-4 w-4" />
                    {tr("بحث")}
                  </Button>
                </div>
              </div>
            </CardContent>
          </Card>

          <Card className="gap-0 overflow-hidden py-0 shadow-none">
            <div className="flex items-center justify-between gap-2 px-4 py-3">
              <div className="text-base font-bold">{tr("سجل حركات الأرقام التشغيلية")}</div>
              <Button variant="outline" size="sm" onClick={() => void exportMovements()} disabled={!movements.length}>
                <Download className="me-2 h-4 w-4" />
                {tr("تصدير")}
              </Button>
            </div>

            {/* TABLE */}
            <CardContent className="p-0">
              <div className="overflow-x-auto">
                <table className="file-table w-full min-w-[1000px]">

                  {/* HEADER */}
                  <thead>
                    <tr>
                      <th>##</th>
                      <th>{tr("التاريخ")}</th>
                      <th>{tr("الصنف")}</th>
                      <th>{tr("الكمية")}</th>
                      <th>{tr("الرقم التشغيلي")}</th>
                      <th>{tr("الحالة")}</th>
                      <th>{tr("رقم الحركة")}</th>
                      {Util.checkUserAccess(11) && <th>{tr("المورد")}</th>}
                      <th>{tr("السند اليدوي")}</th>
                      <th>{tr("تاريخ اخر حركة")}</th>
                      <th>{tr("اجراءات")}</th>
                    </tr>
                  </thead>

                  {/* BODY */}
                  <tbody>
                    {paginatedData.length > 0 ? (
                      paginatedData.map((movement, index) => {
                        const rowIndex =
                          (currentPage - 1) * PAGE_SIZE + index + 1;

                        return (
                          <tr key={movement.id}>
                            <td>{rowIndex}</td>

                            <td>
                              {formatDateToBritish(movement.created_at)}
                            </td>

                            <td>
                              <div>
                                <div className="font-medium">
                                  {movement.product_name}
                                </div>
                                <div className="text-xs text-muted-foreground">
                                  {movement.product_code}
                                </div>
                              </div>
                            </td>

                            <td>
                              <b className="tabular-nums">{movement.quantity}</b>
                            </td>

                            <td>
                              <b className="text-primary">{movement.batch_number}</b>
                            </td>

                            <td>
                              {getMovementBadge(String(movement.status))}
                            </td>

                            <td>{movement.order_number}</td>

                            {Util.checkUserAccess(11) && (
                              <td>{movement.customer_name}</td>
                            )}

                            <td>
                              {movement.reference_number}
                            </td>

                            <td>
                              {movement.last_batch_date && <span dir="ltr" className="whitespace-nowrap">{new Date(movement.last_batch_date).toLocaleString("en-GB", { dateStyle: "short", timeStyle: "short" })}</span>}
                            </td>

                            {/* ACTIONS */}
                            <td>
                              <div className="flex gap-1">

                              <StatusButton
                                value="inUse"
                                tooltip={tr("قيد الإستخدام")}
                                active={movement.status === "inUse"}
                                icon={<Edit className="h-4 w-4" />}
                                onClick={async () => {
                                  if (movement.status === "inUse") return;
                                  handleStatusChange(movement.id, 2);

                                }}
                              />

                              <StatusButton
                                value="closed"
                                tooltip={tr("مغلق")}
                                active={movement.status === "closed"}
                                icon={<Lock className="h-4 w-4" />}
                                onClick={async () => {
                                  if (movement.status === "closed") return;
                                  handleStatusChange(movement.id, 3);
                                }}
                              />

                              <StatusButton
                                value="damaged"
                                tooltip={tr("تالف")}
                                active={movement.status === "damaged"}
                                icon={
                                  <AlertTriangle className="h-4 w-4" />
                                }
                                onClick={async () => {
                                  if (movement.status === "damaged") return;
                                  handleStatusChange(movement.id, 4);
                                }}
                              />

                              {Util.checkUserAccess(13) && (
                                <StatusButton
                                  value="new"
                                tooltip={tr("جديد")}
                                  active={movement.status === "new"}
                                  icon={
                                    <RotateCcw className="h-4 w-4" />
                                  }
                                  onClick={async () => {
                                    if (movement.status === "new") return;
                                    handleStatusChange(movement.id, 1);
                                  }}
                                />
                              )}
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    ) : (
                      <tr>
                        <td colSpan={11} className="p-8 text-center text-muted-foreground">
                          {tr("لا توجد بيانات")}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              {/* PAGINATION */}
              <div className="flex flex-wrap items-center justify-between gap-3 border-t px-4 py-3 text-sm">

                <div>
                  {tr("صفحة ")}{currentPage}{tr(" من ")}{totalPages}
                </div>

                <div className="flex flex-wrap gap-1.5">

                  <Button
                    variant="outline"
                    size="sm"
                    disabled={currentPage === 1}
                    onClick={() => handlePageChange(currentPage - 1)}
                  >
                    {tr("السابق")}
                  </Button>

                  {pages.map((page, index) =>
                    page === "..." ? (
                      <span key={index} className="px-2">...</span>
                    ) : (
                      <Button
                        key={index}
                        size="sm"
                        variant={currentPage === (page as number) ? "default" : "outline"}
                        onClick={() => handlePageChange(page as number)}
                      >
                        {page}
                      </Button>
                    )
                  )}

                  <Button
                    variant="outline"
                    size="sm"
                    disabled={currentPage >= totalPages}
                    onClick={() => handlePageChange(currentPage + 1)}
                  >
                    {tr("التالي")}
                  </Button>

                </div>
              </div>

            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="lots" className="space-y-4">
          <Card className="gap-0 overflow-hidden py-0 shadow-none">
            <div className="px-4 py-3 text-base font-bold">{tr("إدارة الدفعات النشطة")}</div>
            <CardContent className="p-0">
              <div className="overflow-x-auto">
                <table className="file-table w-full min-w-[1000px]">
                  <thead>
                    <tr>
                      <th>{tr("المنتج")}</th>
                      <th>{tr("رقم الدفعة")}</th>
                      <th>{tr("تاريخ الإنتاج")}</th>
                      <th>{tr("تاريخ الانتهاء")}</th>
                      <th>{tr("حالة الصلاحية")}</th>
                      <th>{tr("الكمية الحالية")}</th>
                      <th>{tr("الكمية المتاحة")}</th>
                      <th>{tr("الحالة")}</th>
                      <th>{tr("المورد")}</th>
                      <th>{tr("إجراءات")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {Array.isArray(lots) && lots.length > 0 ? (
                      lots.map((lot) => (
                        <tr key={lot.id}>
                          <td>
                            <div>
                              <div className="font-medium">{lot.product_name}</div>
                              <div className="text-xs text-muted-foreground">{lot.product_code}</div>
                            </div>
                          </td>
                          <td>
                            <b className="text-primary">{lot.lot_number}</b>
                          </td>
                          <td>
                            {lot.manufacturing_date ? formatDateToBritish(lot.manufacturing_date) : "-"}
                          </td>
                          <td>{lot.expiry_date ? formatDateToBritish(lot.expiry_date) : "-"}</td>
                          <td>{getExpiryBadge(lot.expiry_status)}</td>
                          <td className="font-medium">{lot.current_quantity.toLocaleString("en-US")}</td>
                          <td className="font-medium text-primary">{lot.available_quantity.toLocaleString("en-US")}</td>
                          <td>{getStatusBadge(lot.status)}</td>
                          <td>{lot.supplier_name || "-"}</td>
                          <td>
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => {
                                setSelectedLot(lot)
                                setFormData((prev) => ({
                                  ...prev,
                                  lot_id: lot.id.toString(),
                                  unit_cost: lot.unit_cost,
                                }))
                                setShowDialog(true)
                              }}
                            >
                              <Eye className="h-4 w-4" />
                            </Button>
                          </td>
                        </tr>
                      ))
                    ) : (
                      <tr>
                        <td colSpan={10} className="p-8 text-center text-muted-foreground">
                          {tr("لا توجد دفعات للعرض")}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      <Dialog open={showDialog} onOpenChange={setShowDialog}>
        <DialogContent className="max-w-3xl">
          <DialogHeader>
            <DialogTitle className="text-lg font-bold">
              {tr("إضافة حركة دفعة جديدة")}
            </DialogTitle>
          </DialogHeader>

          <form onSubmit={handleSubmit} className="space-y-6">
            {/* Lot Selection */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <Label htmlFor="lot">{tr("الدفعة *")}</Label>
                <Select value={formData.lot_id} onValueChange={handleLotSelect}>
                  <SelectTrigger>
                    <SelectValue placeholder={tr("اختر الدفعة")} />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">{tr("اختر الدفعة")}</SelectItem>
                    {Array.isArray(lots) &&
                      lots.map((lot) => (
                        <SelectItem key={lot.id} value={lot.id.toString()}>
                          {lot.product_name} - {lot.lot_number}{tr(" (متاح: ")}{lot.available_quantity})
                        </SelectItem>
                      ))}
                  </SelectContent>
                </Select>
              </div>

              <div>
                <Label htmlFor="transaction_type">{tr("نوع الحركة *")}</Label>
                <Select
                  value={formData.transaction_type}
                  onValueChange={(value: BatchMovement["transaction_type"]) =>
                    setFormData((prev) => ({ ...prev, transaction_type: value }))
                  }
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="purchase">{tr("شراء")}</SelectItem>
                    <SelectItem value="sale">{tr("بيع")}</SelectItem>
                    <SelectItem value="adjustment">{tr("تعديل كمية")}</SelectItem>
                    <SelectItem value="transfer">{tr("تحويل")}</SelectItem>
                    <SelectItem value="return">{tr("مرتجع")}</SelectItem>
                    <SelectItem value="status_change">{tr("تغيير حالة")}</SelectItem>
                    <SelectItem value="damage">{tr("تلف")}</SelectItem>
                    <SelectItem value="close">{tr("إغلاق دفعة")}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            {/* Selected Lot Info */}
            {selectedLot && (
              <Card className="bg-muted/40 py-0 pb-4 shadow-none">
                <CardContent className="pt-4">
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-sm">
                    <div>
                      <span className="font-medium">{tr("المنتج:")}</span>
                      <div>{selectedLot.product_name}</div>
                    </div>
                    <div>
                      <span className="font-medium">{tr("الكمية الحالية:")}</span>
                      <div>{selectedLot.current_quantity.toLocaleString("en-US")}</div>
                    </div>
                    <div>
                      <span className="font-medium">{tr("الكمية المتاحة:")}</span>
                      <div className="text-primary font-medium">
                        {selectedLot.available_quantity.toLocaleString("en-US")}
                      </div>
                    </div>
                    <div>
                      <span className="font-medium">{tr("الحالة:")}</span>
                      <div>{getStatusBadge(selectedLot.status)}</div>
                    </div>
                  </div>
                </CardContent>
              </Card>
            )}

            {/* Quantity and Cost */}
            {formData.transaction_type !== "status_change" && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <Label htmlFor="quantity">{tr("الكمية *")}</Label>
                  <Input
                    id="quantity"
                    type="number"
                    step="0.01"
                    value={formData.quantity}
                    onChange={(e) =>
                      setFormData((prev) => ({
                        ...prev,
                        quantity: Number.parseFloat(e.target.value) || 0,
                      }))
                    }
                    required
                  />
                </div>

                <div>
                  <Label htmlFor="unit_cost">{tr("تكلفة الوحدة")}</Label>
                  <Input
                    id="unit_cost"
                    type="number"
                    step="0.01"
                    value={formData.unit_cost}
                    onChange={(e) =>
                      setFormData((prev) => ({
                        ...prev,
                        unit_cost: Number.parseFloat(e.target.value) || 0,
                      }))
                    }
                  />
                </div>
              </div>
            )}

            {/* Status Change */}
            {formData.transaction_type === "status_change" && (
              <div>
                <Label htmlFor="new_status">{tr("الحالة الجديدة *")}</Label>
                <Select
                  value={formData.new_status}
                  onValueChange={(value: ProductLot["status"]) =>
                    setFormData((prev) => ({ ...prev, new_status: value }))
                  }
                >
                  <SelectTrigger>
                    <SelectValue placeholder={tr("اختر الحالة الجديدة")} />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="new">{tr("جديد")}</SelectItem>
                    <SelectItem value="in_use">{tr("قيد الاستخدام")}</SelectItem>
                    <SelectItem value="finished">{tr("منتهي")}</SelectItem>
                    <SelectItem value="damaged">{tr("تالف")}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            )}

            {/* Reference */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <Label htmlFor="reference_type">{tr("نوع المرجع")}</Label>
                <Select
                  value={formData.reference_type}
                  onValueChange={(value) => setFormData((prev) => ({ ...prev, reference_type: value }))}
                >
                  <SelectTrigger>
                    <SelectValue placeholder={tr("اختر نوع المرجع")} />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="purchase_order">{tr("أمر شراء")}</SelectItem>
                    <SelectItem value="sales_order">{tr("أمر بيع")}</SelectItem>
                    <SelectItem value="adjustment">{tr("تعديل")}</SelectItem>
                    <SelectItem value="transfer">{tr("تحويل")}</SelectItem>
                    <SelectItem value="manual">{tr("يدوي")}</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div>
                <Label htmlFor="reference_id">{tr("رقم المرجع")}</Label>
                <Input
                  id="reference_id"
                  value={formData.reference_id}
                  onChange={(e) => setFormData((prev) => ({ ...prev, reference_id: e.target.value }))}
                  placeholder={tr("رقم الأمر أو المرجع")}
                />
              </div>
            </div>

            {/* Notes */}
            <div>
              <Label htmlFor="notes">{tr("ملاحظات")}</Label>
              <Textarea
                id="notes"
                value={formData.notes}
                onChange={(e) => setFormData((prev) => ({ ...prev, notes: e.target.value }))}
                rows={3}
              />
            </div>

            {/* Actions */}
            <div className="flex justify-end gap-2 pt-4 border-t">
              <Button type="button" variant="outline" onClick={() => setShowDialog(false)}>
                {tr("إلغاء")}
              </Button>
              <Button type="submit">{tr("حفظ الحركة")}</Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  )
}

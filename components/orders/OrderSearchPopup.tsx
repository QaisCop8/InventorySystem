"use client";

import { tr, appDir } from "@/lib/i18n"
import React, { useState, useEffect, useRef, useMemo, useCallback } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import DataGrid from "../common/DataGrid";
import * as wjGrid from "@grapecity/wijmo.grid";
import DataGridView from "../common/DataGridView";

interface Order {
    id: number;
    customer_name: string;
    order_number: string;
    order_date: Date;
    amount: string;
    reference_number: string;
    customer_order_no: string;
}

interface OrderSearchPopupProps {
    visible: boolean;
    onClose: () => void;
    onSelect: (order: Order) => void;
    type: number;
}

const OrderSearchPopup: React.FC<OrderSearchPopupProps> = ({ visible, onClose, onSelect, type }) => {
    const [orders, setOrders] = useState<Order[]>([]);
    const [searchTerm, setSearchTerm] = useState("");
    const [selectedOrder, setSelectedOrder] = useState<Order | null>(null);
    const gridRef = useRef<wjGrid.FlexGrid | null>(null);
    const searchInputRef = useRef<HTMLInputElement>(null);

    // Load customers
    useEffect(() => {
        if (!visible) return;
        let cancelled = false;

        const fetchOrders = async () => {
            let cancelled = false;

            try {
                const endpoint = type >= 3 ? `/api/vouchers/sales?type=${type}` : `/api/orders/sales?type=${type}`;
                const response = await fetch(endpoint);
                const data = await response.json();
                if (!response.ok || !Array.isArray(data)) throw new Error(data?.error || tr("تعذر تحميل الطلبيات"));
                console.log("Fetched orders data:", data);
                if (!cancelled) {
                    // Ensure we have an array
                    const allRecords = data;
                    console.log("All orders records:", allRecords);
                    // Filter by type: 1 = customer, 2 = supplier
                    const filtered = type === -1 || type >= 3
                        ? allRecords
                        : allRecords.filter((c: any) => Number(c.order_type) === type);

                    // Order by customer_code
                    //filtered.sort((a: any, b: any) => a.id - b.id);

                    console.log("Filtered orders data:", filtered);
                    console.log("Number of filtered orders:", type);
                    // Map to match grid column names
                    const mapped = filtered.map((c: any, index: number) => ({
                        ser: index + 1,
                        id: c.id,
                        order_number: c.order_number,
                        order_date: new Date(c.order_date),
                        customer_name: c.customer_name,
                        amount: c.total_amount,
                        reference_number: c.reference_number,
                        customer_order_no: c.customer_order_no
                    }));
                    console.log("Mapped orders data:", mapped);
                    setOrders(mapped);
                }
            } catch (err) {
                console.error("Failed to fetch customers:", err);
                if (!cancelled) setOrders([]);
            }
        };

        setSearchTerm("")
        fetchOrders();
        return () => {
            cancelled = true;
        };
    }, [visible, type]);

    // Focus search input
    useEffect(() => {
        if (visible) setTimeout(() => searchInputRef.current?.focus(), 0);
    }, [visible]);



    // Search filter
    const searchWordsMatch = (text: string, query: string) => {
        const words = query.trim().toLowerCase().split(/\s+/);
        const normalizedText = (text || "").toLowerCase();
        return words.every((word) => normalizedText.includes(word));
    };

    const filteredOrders = useMemo(() => {
        if (!searchTerm.trim()) return orders;
        return orders.filter(
            (c) =>
                searchWordsMatch(c.customer_name, searchTerm) ||
                searchWordsMatch(c.order_number, searchTerm) ||
                searchWordsMatch(c.amount, searchTerm) ||
                searchWordsMatch(c.reference_number, searchTerm) ||
                searchWordsMatch(c.customer_order_no, searchTerm)

        );
    }, [orders, searchTerm]);

    // DataGrid scheme
    const OrdersScheme = useMemo(() => ({
        name: "OrdersScheme",

        isReport: true,
        columns: [
            { header: "##", name: "ser", width: 50 },
            { header: type === 3 ? tr("رقم الفاتورة") : tr("رقم الطلبية"), name: "order_number", width: 160 },
            { header: type === 3 ? tr("تاريخ الفاتورة") : tr("تاريخ الطلبية"), name: "order_date", width: 130 },
            { header: tr("اسم العميل"), name: "customer_name", width: "*" },
            { header: tr("السند اليدوي"), name: "reference_number", width: 130 },
            { header: tr("رقم طلبية العميل"), name: "customer_order_no", width: 130 },
            { header: tr("المبلغ"), name: "amount", width: 110 },
        ],
    }), [type]);

    // Row click / double click
    const handleRowClick = useCallback((order: Order) => setSelectedOrder(order), []);
    const handleRowDoubleClick = useCallback((order: Order) => { onSelect(order); onClose(); }, [onSelect, onClose]);
    const handleAccept = useCallback(() => { if (selectedOrder) { onSelect(selectedOrder); onClose(); } }, [selectedOrder, onSelect, onClose]);

    useEffect(() => {
        if (!visible) return;

        const handleKeyDown = (e: KeyboardEvent) => {
            if (e.key === "Escape") {
                e.preventDefault();
                onClose();
            }
            if (e.key === "Enter") {
                e.preventDefault();
                if (selectedOrder) {
                    handleRowDoubleClick(selectedOrder); // Accept selected order
                }
            }
        };

        window.addEventListener("keydown", handleKeyDown, true);

        return () => {
            window.removeEventListener("keydown", handleKeyDown, true);
        };
    }, [visible, onClose, handleRowDoubleClick, selectedOrder]);

    if (!visible) return null;


    return (
        // نمط الاستجابة نفسه المستخدَم بـProductSearchPopup.tsx: ملء الشاشة بلا حواف مستديرة على
        // الجوال (بلا ارتفاع ثابت يفيض عن الشاشات القصيرة)، وبطاقة مركزية عادية بارتفاع أقصى 92dvh
        // من sm فما فوق. الأزرار sticky بأسفل البطاقة على الجوال (بدل تعويمها خارج الحدود المرئية
        // عند فيض المحتوى) وتعود لوضعها الطبيعي الثابت على الشاشات الأوسع.
        <div data-search-popup="" className="fixed inset-0 z-50 flex items-stretch justify-center bg-black/40 p-0 sm:items-center sm:px-4 sm:py-6">
            <div
                className="flex h-[100dvh] max-h-[100dvh] w-full max-w-6xl flex-col overflow-y-auto rounded-none border-0 bg-white p-3 shadow-2xl overscroll-contain sm:h-auto sm:max-h-[92dvh] sm:overflow-hidden sm:rounded-lg sm:border sm:p-6"
                dir={appDir()}
            >
                <h3 className="mb-4 shrink-0 text-lg font-semibold text-start">
                    {type === 3 ? tr("بحث الفواتير") : type === 1 ? tr("بحث طلبيات المبيعات") : tr("بحث طلبيات المشتريات")}
                </h3>

                <Input
                    type="text"
                    placeholder={type === 3 ? tr("ابحث عن فاتورة...") : tr("ابحث عن طلبية...")}
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    className="mb-4 shrink-0 p-2 border border-gray-300 rounded w-full text-start"
                    ref={searchInputRef}
                />

                <div className="flex min-h-0 flex-1 flex-col gap-4">
                    {/* overflow-x-auto على الحاوية الخارجية: تغيير عرض أي عمود (سحب حده يدوياً) يوسّع
                        الحاوية min-w-max الداخلية أحياناً لأكثر من عرض هذه البطاقة — بلا overflow هنا
                        كانت الشبكة تفيض بصرياً خارج حدود النافذة المنبثقة نفسها بدل التمرير أفقياً
                        داخلها. */}
                    <div className="min-h-0 flex-1 overflow-auto border rounded shadow-sm p-2">
                        <div className="min-w-max">
                            <DataGridView
                                ref={(g: any) => (gridRef.current = g?.control ?? g ?? null)}

                                dataSource={filteredOrders}
                                scheme={{
                                    isReport: false,

                                    columns: [
                                        { header: "##", name: "ser", width: 50,isReadOnly:true },
                                        { header: type === 3 ? tr("رقم الفاتورة") : tr("رقم الطلبية"), name: "order_number", width: 160,isReadOnly:true },
                                        { header: type === 3 ? tr("تاريخ الفاتورة") : tr("تاريخ الطلبية"), name: "order_date", width: 130 ,isReadOnly:true},
                                        { header: tr("اسم العميل"), name: "customer_name", width: "*" ,isReadOnly:true},
                                        { header: tr("السند اليدوي"), name: "reference_number", width: 130,isReadOnly:true },
                                        { header: tr("رقم طلبية العميل"), name: "customer_order_no", width: 130,isReadOnly:true },
                                        { header: tr("المبلغ"), name: "amount", width: 110 },
                                    ],
                                }}
                                onRowClick={handleRowClick}
                                onRowDoubleClick={handleRowDoubleClick}
                            />
                        </div>
                    </div>
                </div>

                <div className="sticky bottom-0 z-10 mt-3 flex shrink-0 justify-center gap-2 border-t border-slate-200 bg-white/95 py-3 backdrop-blur sm:static sm:mt-4 sm:border-0 sm:bg-transparent sm:py-0">
                    <Button className="erp-btn-primary search-button" onClick={() => selectedOrder && handleRowDoubleClick(selectedOrder)} >
                        {tr("موافق")}
                    </Button>
                    <Button variant="outline" onClick={onClose} className="search-button">{tr("إغلاق")}</Button>
                </div>
            </div>
        </div>
    );
};

export default OrderSearchPopup;

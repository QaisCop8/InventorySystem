"use client";

import { tr, appDir } from "@/lib/i18n"
import React, { useState, useEffect, useRef, useMemo, useCallback } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SearchDialogHeader, searchInputClassName } from "@/components/common/search-dialog-kit";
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
        // الجوال: ملء الشاشة؛ من sm بطاقة في الوسط بارتفاع ثابت والجدول وحده يتمرر
        <div data-search-popup="" className="fixed inset-0 z-50 flex items-stretch justify-center bg-black/40 p-0 sm:items-center sm:p-4">
            <div
                className="flex h-[100dvh] w-full max-w-6xl flex-col overflow-hidden bg-card text-card-foreground shadow-2xl sm:h-[min(640px,88dvh)] sm:rounded-2xl sm:border sm:border-border"
                dir={appDir()}
            >
                <SearchDialogHeader
                    title={type === 3 ? tr("بحث الفواتير") : type === 1 ? tr("بحث طلبيات المبيعات") : tr("بحث طلبيات المشتريات")}
                    count={filteredOrders.length}
                    onClose={onClose}
                />
                <div className="shrink-0 border-b px-4 py-3">
                    <Input
                        type="text"
                        placeholder={type === 3 ? tr("ابحث عن فاتورة...") : tr("ابحث عن طلبية...")}
                        value={searchTerm}
                        onChange={(e) => setSearchTerm(e.target.value)}
                        className={searchInputClassName}
                        ref={searchInputRef}
                    />
                </div>

                <div className="min-h-0 flex-1 p-3">
                    <div className="h-full overflow-hidden rounded-xl border">
                        <DataGridView
                            ref={(g: any) => (gridRef.current = g?.control ?? g ?? null)}
                            containerStyle={{ height: "100%", minHeight: 0, maxHeight: "100%" }}
                            style={{ height: "100%", minHeight: 0, maxHeight: "100%" }}
                            defaultRowHeight={40}
                            autoRowHeights={false}
                            wordWrap={false}
                            dataSource={filteredOrders}
                            scheme={{
                                isReport: false,
                                columns: [
                                    { header: "##", name: "ser", width: 50, isReadOnly: true },
                                    { header: type === 3 ? tr("رقم الفاتورة") : tr("رقم الطلبية"), name: "order_number", width: 130, isReadOnly: true },
                                    { header: type === 3 ? tr("تاريخ الفاتورة") : tr("تاريخ الطلبية"), name: "order_date", width: 120, isReadOnly: true },
                                    { header: tr("اسم العميل"), name: "customer_name", width: "*", minWidth: 160, isReadOnly: true },
                                    { header: tr("السند اليدوي"), name: "reference_number", width: 110, isReadOnly: true },
                                    { header: tr("رقم طلبية العميل"), name: "customer_order_no", width: 130, isReadOnly: true },
                                    { header: tr("المبلغ"), name: "amount", width: 110 },
                                ],
                            }}
                            onRowClick={handleRowClick}
                            onRowDoubleClick={handleRowDoubleClick}
                            dontConvertToCards={true}
                        />
                    </div>
                </div>

                <div className="flex shrink-0 items-center justify-end gap-2 border-t bg-card px-4 py-3">
                    <Button className="h-9 min-w-24 flex-1 sm:flex-none" disabled={!selectedOrder} onClick={() => selectedOrder && handleRowDoubleClick(selectedOrder)}>{tr("موافق")}</Button>
                    <Button variant="outline" onClick={onClose} className="h-9 min-w-24 flex-1 sm:flex-none">{tr("إغلاق")}</Button>
                </div>
            </div>
        </div>
    );
};

export default OrderSearchPopup;

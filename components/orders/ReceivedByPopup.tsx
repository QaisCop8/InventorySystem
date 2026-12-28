"use client";

import { tr, appDir } from "@/lib/i18n"
import React, { useState, useEffect, useRef } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useWorkspaceTabActive } from "@/contexts/workspace-tab-context"

interface OrderForReceived {
  id: number;
  order_number: string;
  received_by?: string;
}

interface ReceivedByPopupProps {
  visible: boolean;
  onClose: () => void;
  onConfirm: (orderValues: Record<number, string>) => void;
  orders?: OrderForReceived[]; // multiple orders
  defaultValue?: string; // single order (legacy)
}

const ReceivedByPopup: React.FC<ReceivedByPopupProps> = ({
  visible,
  onClose,
  onConfirm,
  orders = [],
  defaultValue = "",
}) => {
  const workspaceTabActive = useWorkspaceTabActive()
  const [isBatchMode, setIsBatchMode] = useState(orders.length > 1);
  const [copyToAllValue, setCopyToAllValue] = useState("");
  const [orderValues, setOrderValues] = useState<Record<number, string>>({});
  const copyToAllRef = useRef<HTMLInputElement>(null);
  const singleInputRef = useRef<HTMLInputElement>(null);
  const firstOrderInputRef = useRef<HTMLInputElement>(null);

  // Initialize orderValues from orders or defaultValue
  useEffect(() => {
    if (visible) {
      if (orders.length > 0) {
        setIsBatchMode(orders.length > 1);
        const values: Record<number, string> = {};
        orders.forEach((order) => {
          values[order.id] = order.received_by || "";
        });
        setOrderValues(values);
      } else if (defaultValue) {
        // Legacy single-order mode
        setIsBatchMode(false);
        setOrderValues({ 0: defaultValue });
      }
      setCopyToAllValue("");
    }
  }, [visible, orders, defaultValue]);

  // Keyboard shortcuts: F3 to save, Escape to cancel
  useEffect(() => {
    if (!visible) return;

    // Auto-focus based on mode
    if (isBatchMode && orders.length > 1) {
      // Batch mode: focus copy-to-all field
      setTimeout(() => copyToAllRef.current?.focus(), 0);
    } else if (orders.length === 1) {
      // Single mode: focus first order input field
      setTimeout(() => firstOrderInputRef.current?.focus(), 0);
    }

    const handleKeyDown = (e: KeyboardEvent) => { if (!workspaceTabActive.current) return;
      if (e.key === "F3" || e.code === "F3") {
        e.preventDefault();
        handleConfirm();
      } else if (e.key === "Escape") {
        e.preventDefault();
        handleCancel();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [visible, orderValues]);

  const handleConfirm = () => {
    //const hasAtLeastOne = Object.values(orderValues).some((v) => v.trim());
    //if (hasAtLeastOne) {
      onConfirm(orderValues);
      setOrderValues({});
      setCopyToAllValue("");
    //}
  };

  const handleCancel = () => {
    if (orders.length > 0) {
      const values: Record<number, string> = {};
      orders.forEach((order) => {
        values[order.id] = order.received_by || "";
      });
      setOrderValues(values);
    }
    setCopyToAllValue("");
    onClose();
  };

  const handleCopyToAll = () => {
    if (copyToAllValue.trim()) {
      const updated: Record<number, string> = {};
      Object.keys(orderValues).forEach((key) => {
        const orderId = parseInt(key);
        updated[orderId] = copyToAllValue.trim();
      });
      setOrderValues(updated);
      setCopyToAllValue("");
    }
  };

  if (!visible) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40">
      <div
        className="bg-white rounded-lg shadow-2xl border p-6 flex flex-col w-full max-w-2xl max-h-[80vh] overflow-y-auto"
        dir={appDir()}
      >
        <h3 className="text-lg font-semibold mb-4 text-start">
          {tr("استلمت بواسطة")}
        </h3>

        {/* Batch mode: copy to all section */}
        {isBatchMode && orders.length > 1 && (
          <div className="mb-6 p-4 bg-slate-50 rounded border border-slate-200">
            <p className="text-sm font-medium text-foreground mb-3 text-start">
              {tr("انسخ القيمة إلى جميع الطلبيات المحددة")}
            </p>
            <div className="flex gap-2">
              <Input
                ref={copyToAllRef}
                type="text"
                placeholder={tr("أدخل القيمة واضغظ انسخ الكل")}
                value={copyToAllValue}
                onChange={(e) => setCopyToAllValue(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    //handleCopyToAll();
                  }
                }}
                className="flex-1 p-2 border border-gray-300 rounded text-start"
                maxLength={15}
              />
              <Button
                className="bg-emerald-700 hover:bg-emerald-800 text-white px-4 whitespace-nowrap"
                onClick={handleCopyToAll}
              >
                {tr("انسخ الكل")}
              </Button>
            </div>
          </div>
        )}

        {/* Individual order fields */}
        <div className="space-y-3 mb-6">
          {orders.length > 0 ? (
            orders.map((order, idx) => (
              <div key={order.id} className="flex gap-3 items-end">
                <Input
                  ref={idx === 0 ? firstOrderInputRef : null}
                  type="text"
                  placeholder={order.received_by ? tr("أضف أو عدّل") : tr("أدخل اسم المستلم")}
                  value={orderValues[order.id] || ""}
                  onChange={(e) =>
                    setOrderValues((prev) => ({
                      ...prev,
                      [order.id]: e.target.value,
                    }))
                  }
                  className="flex-1 p-2 border border-gray-300 rounded text-start"
                  maxLength={15}
                />
                <span className="text-sm text-gray-600 whitespace-nowrap text-start">
                  {order.order_number}
                </span>
              </div>
            ))
          ) : (
            <Input
              ref={singleInputRef}
              type="text"
              placeholder={tr("أدخل اسم المستلم")}
              value={orderValues[0] || ""}
              onChange={(e) =>
                setOrderValues((prev) => ({ ...prev, [0]: e.target.value }))
              }
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  handleConfirm();
                }
              }}
              className="p-2 border border-gray-300 rounded w-full text-start"
              maxLength={15}
            />
          )}
        </div>

        {/* Buttons */}
        <div className="flex justify-center gap-4">
          <Button
            className="bg-green-600 hover:bg-green-700 text-white px-6"
            onClick={handleConfirm}
            title="F3"
          >
            {tr("موافق ")}<span className="text-xs me-2 opacity-75">(F3)</span>
          </Button>
          <Button
            className="bg-red-600 hover:bg-red-700 text-white px-6"
            onClick={handleCancel}
            title="Escape"
          >
            {tr("الغاء ")}<span className="text-xs me-2 opacity-75">(Esc)</span>
          </Button>
        </div>
      </div>
    </div>
  );
};

export default ReceivedByPopup;

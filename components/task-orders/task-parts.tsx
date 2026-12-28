"use client"

import { cn } from "@/lib/utils"
import { PRIORITY_LABELS, type Priority } from "./types"
import "./task-orders.css"

// أجزاء مشتركة بين شاشات «تتبع أوامر العمل»: شريط التقدم ووسم الأولوية (العادية لا تُكتب).

export function ProgressLine({ done, total }: { done: number | null; total: number | null }) {
  if (done == null || total == null || total <= 0) return null
  return <div className="tko-progress"><span style={{ width: `${Math.min(100, Math.round((done / total) * 100))}%` }} /></div>
}

export function PriorityTag({ priority }: { priority: string }) {
  if (!priority || priority === "normal") return null
  return <span className={cn("tko-state", priority === "urgent" ? "is-late" : priority === "high" && "is-wait")}>{PRIORITY_LABELS[priority as Priority] || priority}</span>
}

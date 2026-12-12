"use client"

import { createContext, useContext, type ReactNode } from "react"

interface WorkspaceDialogContextValue {
  container: HTMLElement | null
  confined: boolean
  /** تبويب مساحة العمل ظاهر الآن — نافذة في تبويب مخفي لا تكون modal أبداً (كانت تقفل النظام كله وهي غير مرئية) */
  active?: boolean
}

const WorkspaceDialogContext = createContext<WorkspaceDialogContextValue>({ container: null, confined: false, active: true })

export function WorkspaceDialogProvider({
  children,
  container,
  confined,
  active = true,
}: WorkspaceDialogContextValue & { children: ReactNode }) {
  return <WorkspaceDialogContext.Provider value={{ container, confined, active }}>{children}</WorkspaceDialogContext.Provider>
}

export function useWorkspaceDialog() {
  return useContext(WorkspaceDialogContext)
}

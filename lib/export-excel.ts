import { appDir } from "@/lib/i18n"

export type ExcelColumn<T> = { label: string; value: (row: T) => unknown; width?: number }

/** تنزيل صفوف كملف Excel بعناوين الأعمدة المعروضة، وباتجاه لغة الواجهة. الأرقام تبقى أرقاماً. */
export async function exportToExcel<T>(fileName: string, columns: ExcelColumn<T>[], rows: T[]) {
  const XLSX = await import("xlsx")
  const sheet = XLSX.utils.aoa_to_sheet([
    columns.map((column) => column.label),
    ...rows.map((row) => columns.map((column) => column.value(row) ?? "")),
  ])
  sheet["!cols"] = columns.map((column) => ({ wch: column.width || 16 }))
  const book = XLSX.utils.book_new()
  book.Workbook = { Views: [{ RTL: appDir() === "rtl" }] }
  XLSX.utils.book_append_sheet(book, sheet, "Sheet1")
  // محارف لا تقبلها أسماء ملفات ويندوز
  XLSX.writeFile(book, `${fileName.replace(/[\\/:*?"<>|]/g, "-")}.xlsx`)
}

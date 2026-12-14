// ألوان مجموعات الأصناف (شاشة المطعم والكاشير): لون ثابت لكل اسم مجموعة من لوحة الأطباق،
// فبطاقة الصنف وزر مجموعته بنفس اللون في الشاشتين.

export const DISH_TONES: [string, string][] = [["#f08a4b", "#d0562a"], ["#5fbf8f", "#2f8a62"], ["#e2b53f", "#b08418"], ["#5fa8d3", "#2c78a3"], ["#e2627b", "#b03a55"], ["#8f7ae0", "#5b45b8"], ["#4fb8b0", "#23807a"], ["#d98a5f", "#a3542b"]]
const toneIndex = (text: string) => Array.from(text).reduce((sum, char) => sum + char.charCodeAt(0), 0) % DISH_TONES.length
/** تدرّج بطاقة الصنف حسب مجموعته */
export const toneFor = (text: string) => { const [from, to] = DISH_TONES[toneIndex(text)]; return `linear-gradient(140deg, ${from}, ${to})` }
/** اللون الغامق للمجموعة (دائرة/زر المجموعة) */
export const solidTone = (text: string) => DISH_TONES[toneIndex(text)][1]
/** أول حرفين من أول كلمتين — يُعرض على البطاقة بلا صورة */
export const initials = (name: string) => name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join("")
/** حرف المجموعة (بلا «ال» التعريف) */
export const groupLetter = (name: string) => (name.trim().replace(/^ال(?=\S{2,})/, "")[0] || "•")

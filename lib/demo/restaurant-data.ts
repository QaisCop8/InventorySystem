import { dishImage, type DishDrawing } from "./restaurant-images"
import { VAT_PERCENT } from "./supermarket-data"

// بيانات المطعم التجريبي — أطباق عامة، وأشخاص وشركات وهميون بلا أرقام هواتف.
export const RAW_GROUP = "مواد خام"

export const RESTAURANT_SUPPLIERS = ["ملحمة المراعي (تجريبي)", "مزارع الخضار الطازجة (تجريبي)", "مؤسسة المؤونة الغذائية (تجريبي)", "ألبان ومخابز الحي (تجريبي)", "شركة المشروبات الباردة (تجريبي)"]

export const RESTAURANT_CUSTOMERS = [
  "أحمد سالم (تجريبي)", "سارة خليل (تجريبي)", "محمود عيسى (تجريبي)", "ليلى ناصر (تجريبي)", "خالد يوسف (تجريبي)", "هبة عمر (تجريبي)", "يزن حسن (تجريبي)", "رنا إبراهيم (تجريبي)", "طارق سعيد (تجريبي)", "دعاء محمد (تجريبي)",
  "شركة الأفق (تجريبي)", "مكتب النور (تجريبي)", "مدرسة الأمل (تجريبي)", "عيادة الشفاء (تجريبي)", "مؤسسة البناء (تجريبي)",
]

export type Ingredient = { code: string; name: string; unit: string; cost: number; supplier: number; pack: number }
// المادة | الوحدة | التكلفة بلا ضريبة | رقم المورد | أقل كمية شراء
const INGREDIENTS = `صدر دجاج|كغم|24|0|1
دجاج كامل|كغم|15|0|1
لحم غنم|كغم|62|0|1
لحم عجل مفروم|كغم|42|0|1
بندورة|كغم|4|1|1
خيار|كغم|4|1|1
خس|كغم|5|1|1
بصل|كغم|3|1|1
بطاطا|كغم|3.5|1|1
باذنجان|كغم|4|1|1
بقدونس ونعنع|كغم|9|1|1
ليمون|كغم|6|1|1
برتقال|كغم|4|1|1
فواكه مشكلة|كغم|8|1|1
حمص حب|كغم|8|2|1
عدس|كغم|7|2|1
أرز|كغم|7|2|1
طحين|كغم|4|2|1
سكر|كغم|4.5|2|1
طحينة|كغم|17|2|1
زيت نباتي|لتر|9|2|1
زيت زيتون|لتر|32|2|1
بهارات|كغم|40|2|1
زعتر|كغم|30|2|1
شوكولاتة|كغم|28|2|1
قهوة|كغم|46|2|1
شاي|كغم|34|2|1
جبنة موزاريلا|كغم|28|3|1
جبنة بيضاء|كغم|26|3|1
حليب|لتر|5.5|3|1
لبن|كغم|8|3|1
خبز|حبة|0.6|3|20
خبز برجر|حبة|1|3|20`

export const RAW_ITEMS: Ingredient[] = INGREDIENTS.split("\n").map((line, index) => {
  const [name, unit, cost, supplier, pack] = line.split("|")
  return { code: `RM${String(index + 1).padStart(8, "0")}`, name, unit, cost: Number(cost), supplier: Number(supplier), pack: Number(pack) }
})
const rawByName = new Map(RAW_ITEMS.map((item) => [item.name, item]))

export const SIZE_GROUP = "الحجم"
export type DishSize = { name: string; price: number; factor: number }
export type Dish = {
  index: number; code: string; name: string; group: string; price: number; popularity: number
  /** مكونات الطبق الواحد (الحجم الأوسط). فارغة = صنف يُشترى جاهزاً */
  recipe: { item: Ingredient; quantity: number }[]
  sizes: DishSize[]; extras: { name: string; price: number }[]; cost: number; supplier: number | null; drawing: DishDrawing
}

const CHEESE = "جبنة إضافية:4", FRIES = "بطاطا مع الوجبة:6"
// الطبق | السعر شامل الضريبة | الرواج 1-5 | الرسم | المكونات للطبق الواحد أو =التكلفة لصنف جاهز | الأحجام اسم:سعر:نسبة المكونات | الإضافات
const MENU: Record<string, string> = {
  "مقبلات وسلطات": `حمص|14|5|dip,#e6cf9a,#a8b04a|حمص حب:0.12,طحينة:0.04,زيت زيتون:0.02,ليمون:0.03
متبل باذنجان|15|3|dip,#d9cba6,#9c4a3a|باذنجان:0.3,طحينة:0.04,لبن:0.03,زيت زيتون:0.02
فتوش|18|4|salad,#7fa84a,#cf4a35|خس:0.12,بندورة:0.12,خيار:0.1,خبز:1,زيت زيتون:0.02,ليمون:0.03
تبولة|18|3|salad,#4f8a3a,#d2563c|بقدونس ونعنع:0.15,بندورة:0.1,ليمون:0.05,زيت زيتون:0.02
سلطة خضار|15|3|salad,#8db553,#d2563c|بندورة:0.15,خيار:0.15,خس:0.08,زيت زيتون:0.015
بطاطا مقلية|14|5|fries,#eab63f,#c8462f|بطاطا:0.35,زيت نباتي:0.05`,
  "شوربات": `شوربة عدس|14|3|soup,#e0a13c,#5d8a3a|عدس:0.09,بصل:0.04,زيت زيتون:0.01,بهارات:0.003,ليمون:0.02
شوربة دجاج|16|2|soup,#ecd28a,#5d8a3a|صدر دجاج:0.07,بصل:0.03,بطاطا:0.06,بهارات:0.003`,
  "ساندويشات": `شاورما دجاج|20|5|wrap,#c98a4b,#7fa84a|صدر دجاج:0.16,خبز:1,بندورة:0.04,لبن:0.03,بهارات:0.004||${FRIES};${CHEESE}
ساندويش فلافل|9|5|wrap,#8a6a35,#cf4a35|حمص حب:0.06,خبز:1,بندورة:0.05,طحينة:0.02,زيت نباتي:0.03||${FRIES}
برجر لحم|32|5|burger,#6e3f24,#f0bd3c|لحم عجل مفروم:0.16,خبز برجر:1,خس:0.03,بندورة:0.04||${CHEESE};${FRIES}
برجر دجاج|28|4|burger,#d8a04f,#f0bd3c|صدر دجاج:0.16,خبز برجر:1,خس:0.03,زيت نباتي:0.03||${CHEESE};${FRIES}
ساندويش كباب|24|3|wrap,#7d4a2b,#cf4a35|لحم عجل مفروم:0.14,خبز:1,بصل:0.03,بندورة:0.04||${FRIES}
ساندويش جبنة مشوية|16|2|wrap,#f0dca0,#5d8a3a|جبنة بيضاء:0.1,خبز:1,بندورة:0.04`,
  "بيتزا ومعجنات": `بيتزا مارغريتا|36|4|pizza,#fbf0cf,#4f8a3a|طحين:0.22,جبنة موزاريلا:0.18,بندورة:0.12,زيت زيتون:0.01|صغير:26:0.7,وسط:36:1,كبير:48:1.35|${CHEESE}
بيتزا خضار|38|3|pizza,#6f9d3e,#cf4a35|طحين:0.22,جبنة موزاريلا:0.16,بندورة:0.15,بصل:0.05|صغير:28:0.7,وسط:38:1,كبير:50:1.35|${CHEESE}
بيتزا دجاج|44|4|pizza,#d8a04f,#4f8a3a|طحين:0.22,جبنة موزاريلا:0.17,صدر دجاج:0.12,بندورة:0.1|صغير:32:0.7,وسط:44:1,كبير:58:1.35|${CHEESE}
بيتزا مشكلة|46|3|pizza,#a5452e,#6f9d3e|طحين:0.22,جبنة موزاريلا:0.18,لحم عجل مفروم:0.09,بندورة:0.12|صغير:34:0.7,وسط:46:1,كبير:60:1.35|${CHEESE}
مناقيش زعتر|9|4|flat,#6f7a35,#d8c98a|طحين:0.14,زعتر:0.02,زيت زيتون:0.025
مناقيش جبنة|13|4|flat,#f7e7b8,#5d8a3a|طحين:0.14,جبنة بيضاء:0.1`,
  "مشاوي": `شيش طاووق|46|4|skewers,#dc9a45,#cf4a35|صدر دجاج:0.3,لبن:0.04,بصل:0.06,خبز:2,بهارات:0.006
كباب مشوي|52|4|skewers,#7d4a2b,#6f9d3e|لحم عجل مفروم:0.28,بصل:0.08,بندورة:0.1,خبز:2,بهارات:0.006
مشاوي مشكلة|68|3|skewers,#8c5431,#dc9a45|لحم عجل مفروم:0.16,صدر دجاج:0.16,لحم غنم:0.1,بصل:0.08,خبز:2,بهارات:0.008
نصف دجاجة مشوية|42|3|chicken,#c97a34,#6f9d3e|دجاج كامل:0.7,بطاطا:0.2,خبز:1,بهارات:0.006
ريش غنم|88|1|skewers,#6b3a25,#9c4a3a|لحم غنم:0.42,بندورة:0.1,خبز:2,بهارات:0.006`,
  "أطباق رئيسية": `مقلوبة دجاج|42|3|rice,#7a5232,#d9b26a|أرز:0.18,دجاج كامل:0.4,باذنجان:0.15,زيت نباتي:0.03,بهارات:0.006
منسف|78|2|rice,#8c5431,#fbf3e2|لحم غنم:0.35,أرز:0.2,لبن:0.25,خبز:1,بهارات:0.005
مسخن|40|3|flat,#8f3f3a,#d9b26a|دجاج كامل:0.45,بصل:0.25,زيت زيتون:0.05,خبز:2,بهارات:0.008
كبسة دجاج|40|3|rice,#c97a34,#cf4a35|أرز:0.2,دجاج كامل:0.4,بندورة:0.08,بهارات:0.008`,
  "حلويات": `كنافة|18|4|flat,#e8892f,#6f9d3e|جبنة بيضاء:0.1,طحين:0.06,سكر:0.05
كيك شوكولاتة|20|3|cake,#5a3422,#8a5636|شوكولاتة:0.06,طحين:0.05,سكر:0.05,حليب:0.06
أرز بالحليب|12|2|dip,#fbf3e2,#b9793a|أرز:0.04,حليب:0.18,سكر:0.03`,
  "عصائر ومشروبات ساخنة": `عصير برتقال|15|4|glass,#f29b30,#f29b30|برتقال:0.6|صغير:12:0.7,كبير:15:1
ليمون ونعنع|14|5|glass,#c9d66a,#e6d84a|ليمون:0.18,بقدونس ونعنع:0.02,سكر:0.04|صغير:11:0.7,كبير:14:1
كوكتيل فواكه|20|3|glass,#e0644f,#6f9d3e|فواكه مشكلة:0.35,حليب:0.1,سكر:0.02|صغير:16:0.7,كبير:20:1
قهوة عربية|7|4|cup,#4a2c1a,#cdbfa8|قهوة:0.012
شاي بالنعناع|6|4|cup,#a5562a,#7fa84a|شاي:0.004,بقدونس ونعنع:0.005,سكر:0.015`,
  "مشروبات باردة": `ماء معدني|3|5|bottle,#9fcbe0,#3f7fa6|=1.1
كولا|6|5|bottle,#4a2418,#c8362f|=3
مشروب ليمون غازي|6|3|bottle,#a9cf6a,#4f8a3a|=3`,
}

const round = (value: number, digits = 2) => Math.round((value + Number.EPSILON) * 10 ** digits) / 10 ** digits

export const DISH_GROUPS = Object.keys(MENU)
export const DISHES: Dish[] = Object.entries(MENU)
  .flatMap(([group, lines]) => lines.split("\n").map((line) => ({ group, cells: line.split("|") })))
  .map(({ group, cells: [name, price, popularity, drawing, recipeText, sizes = "", extras = ""] }, position) => {
    const ready = recipeText.startsWith("=")
    const recipe = ready ? [] : recipeText.split(",").map((part) => {
      const [ingredient, quantity] = part.split(":")
      const item = rawByName.get(ingredient)
      if (!item) throw new Error(`مكوّن غير معرّف: ${ingredient}`)
      return { item, quantity: Number(quantity) }
    })
    return {
      index: position + 1, code: `RS${String(position + 1).padStart(8, "0")}`, name, group, price: Number(price), popularity: Number(popularity), recipe,
      sizes: sizes ? sizes.split(",").map((part) => { const [size, sizePrice, factor] = part.split(":"); return { name: size, price: Number(sizePrice), factor: Number(factor) } }) : [],
      extras: extras ? extras.split(";").map((part) => { const [extra, extraPrice] = part.split(":"); return { name: extra, price: Number(extraPrice) } }) : [],
      cost: ready ? Number(recipeText.slice(1)) : round(recipe.reduce((sum, line) => sum + line.item.cost * line.quantity, 0)),
      supplier: ready ? 4 : null, drawing: drawing.split(",") as DishDrawing,
    }
  })

export const dishPicture = (dish: Dish) => dishImage(dish.drawing)
export { VAT_PERCENT }

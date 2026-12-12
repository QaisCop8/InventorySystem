import { NextResponse } from 'next/server';
import { getTenantPool } from "@/lib/database";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function Inc_Code(code: string, prefix: string): string {
    let codeValue = code.replace(prefix, '');
    let codeArr = codeValue.split('');
    let i = codeArr.length - 1;

    while (i > 0 && codeArr[i] === ' ') i--;

    if (codeArr[i] === '9') {
        while (codeArr[i] === '9' && i > 0) {
            codeArr[i] = '0';
            i--;
        }
        if (codeArr[i] === '9') {
            codeArr[i] = 'A';
        } else {
            codeArr[i] = String.fromCharCode(codeArr[i].charCodeAt(0) + 1);
        }
    } else {
        if (codeArr[i] === '9') {
            codeArr[i] = 'A';
        } else {
            codeArr[i] = String.fromCharCode(codeArr[i].charCodeAt(0) + 1);
        }
    }

    const newCode = codeArr.join('');
    return newCode;
}
// طول كود الصنف المُولَّد تلقائياً: بادئة حرف واحد + 9 أرقام = 10 خانات إجمالاً (كان 8: بادئة + 7
// أرقام). أكواد قديمة أقصر من CODE_LENGTH (بيانات سابقة لهذا التغيير) تُوسَّع بأصفار بادئة قبل
// الزيادة أدناه بدل تركها تُنتج أكواداً بـ8 خانات إلى الأبد — الأكواد الفعلية المحفوظة مسبقاً بالجدول
// لا تُغيَّر، هذا يُطبَّق فقط على نسخة العمل المحسوبة هنا لتوليد الكود التالي.
const CODE_LENGTH = 10;

const legacyNextCodeAfter = (lastCode: string | null, defaultPrefix: string) => {
    const prefix = lastCode ? lastCode[0] : defaultPrefix;
    let baseCode = lastCode;
    if (baseCode && baseCode.length < CODE_LENGTH) {
        const suffix = baseCode.slice(prefix.length);
        baseCode = prefix + suffix.padStart(CODE_LENGTH - prefix.length, '0');
    }
    return baseCode
        ? `${prefix}${Inc_Code(baseCode, prefix)}`
        : `${prefix}${'0'.repeat(CODE_LENGTH - prefix.length - 1)}1`;
}

// بادئة أحرف + جزء رقمي (I0000000012، 0000001234، 1234): الزيادة رقمية مع الحفاظ على البادئة وعرض
// 10 خانات — كانت الدالة القديمة تعامل أول خانة كبادئة حتى للأكواد الرقمية فيصبح «1234» ⇐ «1000000235»
const nextCodeAfter = (lastCode: string | null, defaultPrefix: string) => {
    const code = String(lastCode ?? '').trim().toUpperCase();
    const m = code.match(/^([A-Z]*)(\d+)$/);
    if (!m) return legacyNextCodeAfter(code || null, defaultPrefix);
    const [, prefix, digits] = m;
    const next = (BigInt(digits) + BigInt(1)).toString();
    return prefix + next.padStart(Math.max(digits.length, CODE_LENGTH - prefix.length), '0');
}

// ?type=services: آخر رقم خدمة (products.type = 2) + 1؛ وإلا آخر رقم صنف (غير الخدمات) + 1.
// الرقم الناتج يُتخطّى إن كان مستخدماً مسبقاً لأي صنف/خدمة (قد تشترك البادئة بين النوعين).
export async function GET(request: Request) {
    const databaseUrl = (process.env.DATABASE_URL || "").trim();
    const isBuildPhase = process.env.NEXT_PHASE === "phase-production-build";
    const url = new URL(request.url);
    const isService = url.searchParams.get("type") === "services";
    // ?group_id= (إعداد «جلب اخر رقم صنف تابع للمجموعة»): آخر رقم صنف في مجموعة الصنف (main_stock_id) + 1،
    // وإن لم يكن في المجموعة أصناف بعد ⇐ آخر رقم صنف عام + 1 كالمعتاد
    const groupId = Number(url.searchParams.get("group_id")) || 0;
    const defaultPrefix = isService ? 'S' : 'I';

    if (isBuildPhase || !databaseUrl) {
        return NextResponse.json({ lastCode: `${defaultPrefix}000000001` });
    }

    try {
        const pool = await getTenantPool();
        const grouped = groupId > 0 && !isService
            ? await pool.query(
                `SELECT product_code FROM products
                 WHERE main_stock_id = $1 AND COALESCE(type, 1) <> 2 AND COALESCE(product_code, '') <> ''
                 ORDER BY LENGTH(product_code) DESC, product_code DESC LIMIT 1`, [groupId])
            : null;
        const result = grouped?.rows.length ? grouped : await pool.query(
            `SELECT product_code FROM products
             WHERE ${isService ? 'COALESCE(type, 1) = 2' : 'COALESCE(type, 1) <> 2'} AND COALESCE(product_code, '') <> ''
             ORDER BY product_code DESC LIMIT 1`
        );
        const isTaken = async (code: string) =>
            (await pool.query('SELECT 1 FROM products WHERE UPPER(TRIM(product_code)) = UPPER($1) LIMIT 1', [code])).rows.length > 0;
        // رقم المجموعة التالي (آخر رقم بالمجموعة + 1) إن لم يكن مستخدماً؛ وإن كان مستخدماً (أرقام المجموعات
        // متداخلة) ⇐ أكبر رقم صنف عام + 1 كي لا يتكرر رقم الصنف
        if (grouped?.rows.length) {
            const candidate = nextCodeAfter(grouped.rows[0].product_code, defaultPrefix);
            if (!(await isTaken(candidate))) return NextResponse.json({ lastCode: candidate });
        }
        const globalLast = grouped?.rows.length ? await pool.query(
            `SELECT product_code FROM products
             WHERE COALESCE(type, 1) <> 2 AND COALESCE(product_code, '') <> ''
             ORDER BY product_code DESC LIMIT 1`
        ) : result;
        let newCode = nextCodeAfter(globalLast.rows[0]?.product_code ?? null, defaultPrefix);
        for (let attempt = 0; attempt < 50; attempt += 1) {
            if (!(await isTaken(newCode))) break;
            newCode = nextCodeAfter(newCode, defaultPrefix);
        }

        return NextResponse.json({ lastCode: newCode });
    } catch (error) {
        console.error("[getLastProductCode] Failed to resolve latest product code:", error);
        return NextResponse.json({ lastCode: "I0000000001" });
    }
}
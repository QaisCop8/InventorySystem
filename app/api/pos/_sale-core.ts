import { salesTaxRate } from "@/lib/tax-policy"
import { NextRequest, NextResponse } from "next/server"
import sql, { withTenantTransaction } from "@/lib/database"
import { POST as createSalesVoucher } from "@/app/api/sales-vouchers/route"
import { POST as createStockVoucher } from "@/app/api/stock-vouchers/route"
import { regenerateVoucherCode, STOCK_OUT_VCH_TYPE, ensureTables as ensureStockVoucherTables } from "@/app/api/stock-vouchers/_lib"
import { ensureTables as ensureVoucherTables } from "@/app/api/receipts/_lib"
import { ensureTables, generateSalesVoucherCode, SALES_INVOICE_VCH_TYPE, RETURN_SELL_VCH_TYPE } from "@/app/api/sales-vouchers/_lib"
import { canUsePosCashierPermission, ensurePosTables, getOpenPosSession, getPosPoint, requestUserId } from "./_lib"
import { getPosCurrencies } from "@/lib/pos-currencies"
import { itemLevelVatEnabled, itemVatRates } from "@/lib/item-vat-server"
import { computeVoucherTax } from "@/lib/item-vat"
import { needsPosReceipt } from "@/lib/pos-receipt"
import { validatePosAccounts } from "@/lib/pos-account-validation"
import { resolvePosCashAccount } from "@/lib/pos-accounts"
import { createPosReceipt, createPosReturnPayment } from "./_receipts"
import { loadStoredSettings } from "@/app/api/settings/system/route"
import { applyPosCampaigns, combinedDiscountPercent, type PosCampaignLine } from "@/lib/pos-campaigns"
import { getPosCampaigns, getPosCampaignUsage } from "@/lib/pos-campaign-storage"
import { permissionRequiredBody, type ApprovalScope } from "@/lib/permission-approvals"
import { discountCardAmount, discountCardProblem, ensureDiscountCardTables, findDiscountCard, localDate as discountCardDate } from "@/lib/pos-discount-cards"
import { AidInputError, checkAidCode, ensureAidTables, redeemAidVoucher } from "@/lib/aid-program"
import { checkLoyaltyPayment, ensureLoyaltyTables, LOYALTY_PAYMENT_METHOD, LoyaltyError, queueLoyaltySms, redeemLoyaltyPoints, syncVoucherEarn } from "@/lib/loyalty"


const localDate = () => {
  const date = new Date()
  const pad = (value: number) => String(value).padStart(2, "0")
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}


// حفظ عملية بيع/مردود/هدية بمنطق نقطة البيع: فاتورة المبيعات + سند القبض/الصرف + الشيكات + بطاقات الهدايا والخصم.
// point = إعدادات البيع (فرع، مستودع، عملة، دفاتر، حسابات) — نقطة بيع الكاشير أو موقع المطعم.
// session = عهدة الكاشير المفتوحة؛ null (شاشة المطعم) ⇐ لا تُحدَّث العهدة ولا سجل الكاشير.
// يُستدعى داخل withTenantTransaction بعد فحص الصلاحيات من المستدعي.
// discountOverride: صلاحية "السماح بتجاوز نسبة الخصم في الاعدادات" (أو موافقة برمز تفعيل) — بدونها يُرفض تجاوز أعلى نسبة خصم
// برد 403 يحمل permission_required فيعرض المتصفح نافذة إرسال رمز التفعيل للمدير ومسؤول النظام.
export async function savePosSaleCore(request: NextRequest, data: any, ctx: { userId: string; point: any; session: any | null; clientSaleId: string; discountOverride?: { scope: ApprovalScope; allowed: (percent: number) => Promise<boolean> } }) {
      const {userId,point,session,clientSaleId}=ctx
      // قياس زمن مراحل الحفظ (Server-Timing + سجل الخادم عند البطء) لتحديد المرحلة البطيئة فعلياً
      const timing=saleTimer()
      const pointId=Number(point.id)||null
      const systemSettings=await loadStoredSettings()
      // نسبة سياسة الضريبة لتاريخ البيع وفرع النقطة (lib/tax-policy.ts) وإلا النسبة العامة — نفس ما تحلّه فاتورة المبيعات
      const {policy:taxPolicy,rate:taxRate}=await salesTaxRate(systemSettings,{date:data.vch_date,branchId:point.branch_id})
      const discountLimit=Math.min(100,Math.max(0,Number(point.max_discount_percent??100)))
      // الموافقة على التجاوز مرتبطة بالنسبة التي وافق عليها المدير: نسبة أعلى منها تتطلب موافقة جديدة
      const requiredPercent=(percent:number)=>Math.ceil(percent*100-0.0001)/100
      const canExceedDiscount=async(percent:number)=>ctx.discountOverride?ctx.discountOverride.allowed(requiredPercent(percent)):false
      const discountLimitDenied=(message:string,percent:number)=>NextResponse.json(permissionRequiredBody(ctx.discountOverride?.scope||"pos","overrideDiscount",message,{max_percent:requiredPercent(percent)}),{status:403})
      for(const item of data.items){
        const gross=Number(item.price??item.unit_price)*Number(item.quantity??item.qnty)
        const discount=Number(item.discount_percent??item.discount??0)
        if(!Number.isFinite(gross)||gross<0||!Number.isFinite(discount)||discount<0||discount>100||gross*discount/100>gross+0.009){
          return NextResponse.json({error:`خصم الصنف ${String(item.product_name||item.item_name||"")} يجب ألا يتجاوز قيمته أو 100%`},{status:400})
        }
        if(discount>discountLimit+0.001&&!await canExceedDiscount(discount)){
          return discountLimitDenied(`خصم الصنف ${String(item.product_name||item.item_name||"")} (${discount}%) يتجاوز أعلى نسبة خصم مسموحة (${discountLimit}%) — يلزم صلاحية السماح بتجاوز نسبة الخصم في الاعدادات`,discount)
        }
      }
      if(!["sale","return","gift"].includes(String(data.pos_mode)))return NextResponse.json({error:"نوع حركة نقطة البيع غير صالح"},{status:400})
      const isReturn=data.pos_mode==="return"
      const isGift=data.pos_mode==="gift"
      const campaignRows=!isReturn&&!isGift?await getPosCampaigns():[]
      const hasFirstQuantityCampaign=campaignRows.some((campaign:any)=>Number(campaign.type_id)===5)
      if(hasFirstQuantityCampaign)await sql`SELECT pg_advisory_xact_lock(hashtext('pos-first-quantity-campaigns'))`
      const campaignUsage=hasFirstQuantityCampaign?await getPosCampaignUsage():{}
      const saleTime=new Date(String(data.vch_date||"").replace(" ","T"))
      const campaignResult=!isReturn&&!isGift?applyPosCampaigns(data.items.map((item:any)=>({
        id:Number(item.product_id||item.item_id),unit_id:Number(item.unit_id)||null,
        quantity:Number(item.quantity??item.qnty??0),price:Number(item.price??item.unit_price??0),
        discount:Number(item.discount_percent??item.discount??0),
      })) as PosCampaignLine[],campaignRows as any[],{
        branchId:Number(point.branch_id),warehouseId:Number(point.main_warehouse_id),priceClassId:Number(point.price_category_id),
      },Number.isNaN(saleTime.getTime())?new Date():saleTime,campaignUsage):{items:[],invoiceDiscount:0,campaignId:0}
      const availableCurrencies=await getPosCurrencies(Number(point.currency_id), String(data.vch_date || localDate()).slice(0, 10))
      const pointRate=Number(availableCurrencies.find(row=>row.currency_id===Number(point.currency_id))?.exchange_rate)||1
      if(isReturn&&!point.allow_returns)return NextResponse.json({error:"المردودات غير مفعلة لهذه النقطة"},{status:400})
      if(isGift){
        if(!point.allow_gifts)return NextResponse.json({error:"الهدايا غير مفعلة لهذه النقطة"},{status:400})
        if((data.pos_payments||[]).some((payment:any)=>Number(payment.amount)>0))return NextResponse.json({error:"الهدية لا تتطلب تفاصيل دفع"},{status:400})
        const bookId=Number(point.sales_book_id)
        const code=await regenerateVoucherCode(request.url,STOCK_OUT_VCH_TYPE,bookId)
        if(!code)return NextResponse.json({error:"تعذر توليد رقم سند إخراج الهدية"},{status:400})
        const forwarded=new NextRequest(new URL("/api/stock-vouchers",request.url),{
          method:"POST",headers:request.headers,body:JSON.stringify({
            vch_type:STOCK_OUT_VCH_TYPE,vch_code:code,vch_book_id:bookId,
            vch_date:data.vch_date,manual_date:data.manual_date,branch_id:Number(point.branch_id),
            currency_id:Number(point.currency_id),rate:pointRate,
            to_store_id:Number(point.main_warehouse_id),account_id:data.account_id||null,
            customer_name:data.customer_name||"",note:data.note||"هدية من نقطة البيع",
            status:2,insert_user:userId,
            items:data.items.map((item:any)=>({...item,product_id:Number(item.product_id||item.item_id),store_id:Number(point.main_warehouse_id),warehouse_id:Number(point.main_warehouse_id),total_price:0,line_amount:0})),
          }),
        })
        const response=await createStockVoucher(forwarded)
        if(!response.ok)return response
        const saved=await response.clone().json()
        await sql`UPDATE voucher_header_tbl SET pos_client_sale_id=${clientSaleId},pos_point_id=${pointId},pos_session_id=${session?Number(session.id):null},shift_guid=${session?String(session.shift_guid):null}::uuid WHERE id=${Number(saved.id)}`
        return response
      }
      // "الضريبة على مستوى الصنف": فاتورة المبيعات تحسب ضريبة كل سطر بنسبة الصنف (صنف بلا نسبة ⇐ 0، lib/item-vat.ts)،
      // فسعر الكاشير الشامل يُفكّ بنسبة الصنف نفسها — كان يُفكّ بنسبة النظام فيختلف إجمالي الفاتورة عن الدفعات ويُرفض الحفظ
      const itemRates=await itemLevelVatEnabled()?await itemVatRates(data.items.map((item:any)=>Number(item.product_id||item.item_id)),taxPolicy):null
      const lineTaxRate=(item:any)=>itemRates?Math.max(0,Number(itemRates.get(Number(item.product_id||item.item_id))??0)):taxRate
      const invoiceItems=data.items.map((item:any,index:number)=>{
        const displayedPrice=Number(item.price??item.unit_price??0)
        const lineRate=lineTaxRate(item)
        const taxFactor=1+lineRate/100
        const netPrice=lineRate>0?displayedPrice/taxFactor:displayedPrice
        const quantity=Number(item.quantity??item.qnty??0)
        const campaignDiscount=Number(campaignResult.items[index]?.campaign_discount||0)/taxFactor
        const roundedPrice=Math.round(netPrice*10000)/10000
        const regularDiscountPercent=Number(item.discount_percent??item.discount??0)
        const savedCampaignDiscount=Math.round(campaignDiscount*10000)/10000
        const effectiveDiscountPercent=combinedDiscountPercent(quantity,roundedPrice,regularDiscountPercent,savedCampaignDiscount)
        return {...item,unit_price:roundedPrice,price:roundedPrice,discount:effectiveDiscountPercent,discount_percent:regularDiscountPercent,pos_discount_percent:regularDiscountPercent,campaign_discount:savedCampaignDiscount,campaign_id:campaignResult.items[index]?.campaign_id||null,total_price:Math.round(roundedPrice*quantity*100)/100,line_amount:Math.max(0,Math.round((roundedPrice*quantity*(1-regularDiscountPercent/100)-savedCampaignDiscount)*100)/100)}
      })
      const lineNet=(item:any)=>Number(item.unit_price)*Number(item.quantity)*(1-Number(item.discount_percent??item.discount??0)/100)-Number(item.campaign_discount||0)
      const itemNetSubtotal=invoiceItems.reduce((sum:number,item:any)=>sum+lineNet(item),0)
      // تحويل خصم الفاتورة الشامل (الحملات/بطاقة الخصم) إلى صافٍ: خصم السند يتوزع على الأسطر بالتناسب مع صافيها، فمع ضريبة
      // الأصناف يُستخدم متوسط نسبها المرجّح بالصافي حتى يطابق الإجمالي المحسوب في فاتورة المبيعات
      const campaignTaxFactor=itemRates
        ?(itemNetSubtotal>0?1+invoiceItems.reduce((sum:number,item:any)=>sum+lineNet(item)*lineTaxRate(item),0)/itemNetSubtotal/100:1)
        :1+taxRate/100
      const manualInvoiceDiscount=itemNetSubtotal*Math.max(0,Number(data.discount_value||0))/100
      // أعلى نسبة خصم في إعدادات نقطة البيع تشمل مجموع الخصم اليدوي: خصومات الأصناف + خصم الفاتورة كنسبة من قيمة
      // الفاتورة قبل أي خصم (خصم الحملات وبطاقة الخصم آليان فلا يدخلان) — كان يُفحص خصم كل صنف وحده فقط.
      const grossBeforeDiscounts=invoiceItems.reduce((sum:number,item:any)=>sum+Number(item.unit_price)*Number(item.quantity),0)
      const itemDiscountAmount=invoiceItems.reduce((sum:number,item:any)=>sum+Number(item.unit_price)*Number(item.quantity)*Number(item.discount_percent??0)/100,0)
      const manualDiscountPercent=grossBeforeDiscounts>0?(itemDiscountAmount+manualInvoiceDiscount)/grossBeforeDiscounts*100:0
      if(manualDiscountPercent>discountLimit+0.01&&!await canExceedDiscount(manualDiscountPercent))return discountLimitDenied(`مجموع خصم الفاتورة وخصم الأصناف (${manualDiscountPercent.toFixed(2)}%) يتجاوز أعلى نسبة خصم مسموحة (${discountLimit}%) — يلزم صلاحية السماح بتجاوز نسبة الخصم في الاعدادات`,manualDiscountPercent)
      let totalInvoiceDiscount=manualInvoiceDiscount+campaignResult.invoiceDiscount/campaignTaxFactor
      let payments=(Array.isArray(data.pos_payments)?data.pos_payments:[]).map((payment:any)=>{
        const method=String(payment.payment_method||payment.method||"cash")
        // قسيمة المساعدة: حسابها حساب الجهة المانحة للنشاط، يُحدَّد بعد التحقق من الرمز أدناه
        const configured:Record<string,number|null>={cash:Number(point.cash_account_id)||null,card:Number(point.card_account_id)||null,cheque:Number(point.cheque_account_id)||null,account:null,gift_card:Number(point.gift_account_id)||null,aid_voucher:null,[LOYALTY_PAYMENT_METHOD]:null}
        return {...payment,payment_method:method,account_id:configured[method]||null}
      })
      const hasChequePayment=payments.some((payment:any)=>Number(payment.currency_amount??payment.amount)>0&&payment.payment_method==="cheque")
      const hasCreditPayment=payments.some((payment:any)=>Number(payment.currency_amount??payment.amount)>0&&payment.payment_method==="account")
      const hasCashPayment=payments.some((payment:any)=>Number(payment.currency_amount??payment.amount)>0&&payment.payment_method==="cash")
        ||(Array.isArray(data.cash_currency_amounts)&&data.cash_currency_amounts.some((entry:any)=>Number(entry.amount)>0))
      const hasCardPayment=payments.some((payment:any)=>Number(payment.currency_amount??payment.amount)>0&&payment.payment_method==="card")
      // أي دفع بالبطاقة (منفرداً أو مع النقد) بلا شيكات/ذمم: الفاتورة على «الحساب النقدي» لنقطة البيع
      // وسند القبض المرتبط يقبض من نفس الحساب — وإلا قُيّدت الفاتورة نقدية على الصندوق ثم قبضت البطاقة مرة أخرى
      const useCashCardAccount=hasCardPayment&&!hasChequePayment&&!hasCreditPayment
      const customerRequired=hasChequePayment||hasCreditPayment
      const paymentCustomerIds=payments.filter((payment:any)=>Number(payment.currency_amount??payment.amount)>0&&["cheque","account"].includes(payment.payment_method))
        .map((payment:any)=>Number(payment.customer_id ?? data.pos_customer_id))
      if(paymentCustomerIds.some((id:number)=>!Number.isSafeInteger(id)||id<=0))return NextResponse.json({error:"اختر العميل في تفاصيل الدفع بدلاً من العميل النقدي"},{status:400})
      if(new Set(paymentCustomerIds).size>1)return NextResponse.json({error:"يجب أن يكون عميل الشيكات والذمم نفس العميل"},{status:400})
      if(customerRequired)data.pos_customer_id=paymentCustomerIds[0]
      if(useCashCardAccount){
        const cashAccount=Number(point.walk_in_account_id)
          ? (await sql`SELECT id,name FROM account_tbl WHERE id=${Number(point.walk_in_account_id)} AND COALESCE(status,1)<>3`)[0]
          : null
        if(!cashAccount)return NextResponse.json({error:"يجب تعريف الحساب النقدي في إعدادات نقطة البيع"},{status:400})
        data.account_id=Number(cashAccount.id);data.customer_name=String(cashAccount.name)
      }else if(customerRequired || Number(data.pos_customer_id)>0){
        const customerId=Number(data.pos_customer_id)
        const customer=customerId?(await sql`SELECT id,name FROM account_tbl WHERE id=${customerId} AND COALESCE(status,1)<>3 AND type IN (2,3,5)`)[0]:null
        if(!customer)return NextResponse.json({error:"اختر العميل في تفاصيل الدفع بدلاً من العميل النقدي"},{status:400})
        data.account_id=Number(customer.id);data.customer_name=String(customer.name)
        for(const payment of payments)if(payment.payment_method==="account")payment.account_id=Number(customer.id)
      }else{
        data.account_id=null;data.customer_name="عميل نقدي"
      }
      if(Array.isArray(data.cash_currency_amounts)){
        const currencies=availableCurrencies,seen=new Set<number>()
        const cashPayments=[] as any[]
        for(const entry of data.cash_currency_amounts){
          const currencyId=Number(entry.currency_id),currency=currencies.find(row=>row.currency_id===currencyId),original=Number(entry.amount)
          if(!currency||seen.has(currencyId)||!Number.isFinite(original)||original<0||Math.abs(Math.round(original*100)-original*100)>0.000001)
            return NextResponse.json({error:"تفاصيل النقد حسب العملة غير صالحة"},{status:400})
          seen.add(currencyId)
          if(original>0)cashPayments.push({payment_method:"cash",account_id:Number(point.cash_account_id),amount:Math.round(original*currency.rate_to_point*100)/100,currency_id:currencyId,currency_amount:original,exchange_rate:currency.rate_to_point,reference:""})
        }
        payments=[...payments.filter((payment:any)=>payment.payment_method!=="cash"),...cashPayments]
      }
      for(const payment of payments){
        const currencyId=Number(payment.currency_id||point.currency_id),currency=availableCurrencies.find(row=>row.currency_id===currencyId)
        const original=Number(payment.currency_amount??payment.amount)
        if(!currency||!Number.isFinite(original)||original<0||Math.abs(Math.round(original*100)-original*100)>0.000001)
          return NextResponse.json({error:"عملة أو مبلغ الدفع غير صالح"},{status:400})
        if(payment.payment_method==="gift_card"&&currencyId!==Number(point.currency_id))
          return NextResponse.json({error:"بطاقة الهدية يجب أن تكون بعملة نقطة البيع"},{status:400})
        payment.currency_id=currencyId;payment.currency_amount=original;payment.exchange_rate=currency.rate_to_point
        payment.amount=Math.round(original*currency.rate_to_point*100)/100
      }
      // الباقي للعميل يُرَدّ دائماً بعملة نقطة البيع: العميل قد يدفع بعملة أخرى (مثلاً 100 USD = 310 لفاتورة 100) فيُرَدّ 210 بعملة النقطة.
      // الفاتورة وقيدها تُسجَّل بصافي النقد بعملة النقطة، أما الصندوق (عهدة العملات) فيسجل المستلم بعملته ويخصم الباقي من عملة النقطة.
      const cashChange=Math.round(Number(data.cash_change_amount||0)*100)/100
      let drawerCash:any[]|null=null
      if(cashChange!==0){
        if(!Number.isFinite(cashChange)||cashChange<0||isReturn||isGift)return NextResponse.json({error:"مبلغ الباقي للعميل غير صالح"},{status:400})
        const tendered=payments.filter((payment:any)=>payment.payment_method==="cash"&&Number(payment.amount)>0)
        const tenderedTotal=Math.round(tendered.reduce((sum:number,payment:any)=>sum+Number(payment.amount),0)*100)/100
        if(cashChange>tenderedTotal+0.009)return NextResponse.json({error:"الباقي للعميل أكبر من المبلغ النقدي المستلم"},{status:400})
        const pointCurrencyId=Number(point.currency_id),cashAccountId=Number(point.cash_account_id)
        const drawerRows=tendered.map((payment:any)=>({...payment}))
        let own=drawerRows.find((payment:any)=>Number(payment.currency_id)===pointCurrencyId)
        if(!own){own={payment_method:"cash",account_id:cashAccountId,amount:0,currency_id:pointCurrencyId,currency_amount:0,exchange_rate:1,reference:""};drawerRows.push(own)}
        drawerCash=drawerRows
        own.amount=Math.round((Number(own.amount)-cashChange)*100)/100
        own.currency_amount=Math.round((Number(own.currency_amount)-cashChange)*100)/100
        const netCash=Math.round((tenderedTotal-cashChange)*100)/100
        payments=[...payments.filter((payment:any)=>payment.payment_method!=="cash"),
          ...(netCash>0?[{payment_method:"cash",account_id:cashAccountId,amount:netCash,currency_id:pointCurrencyId,currency_amount:netCash,exchange_rate:1,reference:""}]:[])]
      }
      if(isReturn){
        for(const payment of payments.filter((row:any)=>row.payment_method==="cash")){
          payment.account_id=await resolvePosCashAccount(point,userId,Number(payment.currency_id||point.currency_id))
        }
      }
      const accountIssue=validatePosAccounts(point,payments,{mode:String(data.pos_mode),taxAmount:itemRates?Math.max(0,...invoiceItems.map((item:any)=>lineTaxRate(item))):taxRate,returnAccountIds:invoiceItems.map((item:any)=>item.account_id),customerAccountId:data.account_id})
      if(accountIssue)return NextResponse.json({error:accountIssue},{status:400})
      for(const payment of payments.filter((row:any)=>Number(row.amount)>0)){
        if(payment.payment_method==="account"){
          const customerId=Number(data.pos_customer_id)
          if(!customerId||customerId!==Number(data.account_id)||!(await sql`SELECT id FROM account_tbl WHERE id=${customerId} AND COALESCE(status,1)<>3 AND type IN (2,3,5)`)[0])
            return NextResponse.json({error:"اختر عميلاً صالحاً لتفاصيل الدفع"},{status:400})
        }
        if(payment.payment_method==="cheque"){
          if(!String(payment.cheque_account||"").trim()||!String(payment.reference||"").trim())
            return NextResponse.json({error:"رقم الحساب ورقم الشيك مطلوبان"},{status:400})
          if(String(payment.cheque_account).trim().length>20||String(payment.reference).trim().length>20)
            return NextResponse.json({error:"رقم الحساب ورقم الشيك يجب ألا يتجاوزا 20 حرفاً"},{status:400})
          const due=String(payment.due_date||"")
          if(!/^\d{4}-\d{2}-\d{2}$/.test(due)||due<new Date().toISOString().slice(0,10))
            return NextResponse.json({error:"تاريخ استحقاق الشيك غير صالح"},{status:400})
          const bankId=Number(payment.bank_id),branchId=Number(payment.branch_id)
          const validBank=bankId>0&&(await sql`SELECT id FROM banks WHERE id=${bankId} AND COALESCE(status,1)=1`)[0]
          const validBranch=branchId>0&&(await sql`SELECT id FROM branches WHERE id=${branchId} AND bank_id=${bankId} AND COALESCE(status,1)=1`)[0]
          if(!validBank||!validBranch)return NextResponse.json({error:"اختر بنكاً وفرعاً صالحين للشيك"},{status:400})
        }
        if(payment.payment_method==="card"){
          // دفعة عبر جهاز الدفع (lib/pinpad.ts): رقم البطاقة يأتي مقنّعاً من الجهاز (مثل 4111****1111) أو مرجع QR
          const pinpad=payment.pinpad&&typeof payment.pinpad==="object"?payment.pinpad:null
          const digits=String(payment.reference||"").replace(/[\s-]/g,"")
          const cardTypeId=Number(payment.card_type_id)
          if(!cardTypeId||(!pinpad&&!/^\d+$/.test(digits))||(pinpad&&!String(pinpad.auth_code||pinpad.trans_id||"").trim()))
            return NextResponse.json({error:"رقم البطاقة أو نوعها غير صالح"},{status:400})
          if(!(await sql`SELECT id FROM credit_cards_types_tbl WHERE id=${cardTypeId} AND currency_id=${Number(point.currency_id)} AND COALESCE(status,1)=1`)[0])
            return NextResponse.json({error:"نوع البطاقة غير متاح"},{status:400})
          const lastDigits=digits.replace(/\D/g,"").slice(-4)
          payment.reference=lastDigits?`****${lastDigits}`:digits.slice(0,40)
          payment.card_meta=pinpad?{entry:"pinpad",machine:Number(pinpad.machine_id)||null,auth:String(pinpad.auth_code||"").slice(0,40),trans:String(pinpad.trans_id||"").slice(0,60),terminal:String(pinpad.terminal_id||"").slice(0,60),merchant:String(pinpad.merchant||"").slice(0,120)}:{entry:"manual"}
        }
        if(payment.payment_method==="account"&&!Number(data.pos_customer_id))return NextResponse.json({error:"اختر العميل للدفع على الحساب"},{status:400})
        if(payment.payment_method==="gift_card"&&!String(payment.reference||"").trim())return NextResponse.json({error:"رقم بطاقة الهدية مطلوب"},{status:400})
      }
      if(payments.some((payment:any)=>!Number.isFinite(Number(payment.amount))||Number(payment.amount)<0))return NextResponse.json({error:"مبلغ الدفع غير صالح"},{status:400})
      payments=payments.filter((payment:any)=>Number(payment.amount)>0)
      // قسيمة مساعدة (lib/aid-program.ts): رمز + رقم سري يُتحقق منهما هنا مع قفل صف المستفيد حتى نهاية الحفظ، والمبلغ لا يتجاوز
      // رصيده ولا قيمة الأصناف المسموحة في النشاط (بعد توزيع خصم الفاتورة على الأسطر بالتناسب). الخصم من الرصيد بعد حفظ الفاتورة.
      const aidPayments=payments.filter((payment:any)=>payment.payment_method==="aid_voucher")
      let aidCheck:Awaited<ReturnType<typeof checkAidCode>>|null=null
      if(aidPayments.length){
        if(isReturn||isGift)return NextResponse.json({error:"قسيمة المساعدة متاحة لفواتير البيع فقط"},{status:400})
        if(aidPayments.length>1)return NextResponse.json({error:"قسيمة مساعدة واحدة فقط لكل فاتورة"},{status:400})
        const aid=aidPayments[0]
        if(Number(aid.currency_id)!==Number(point.currency_id))return NextResponse.json({error:"قسيمة المساعدة يجب أن تكون بعملة نقطة البيع"},{status:400})
        const lineGross=data.items.map((item:any,index:number)=>({product_id:Number(item.product_id||item.item_id),amount:Number(item.price??item.unit_price??0)*Number(item.quantity??item.qnty??0)*(1-Number(item.discount_percent??item.discount??0)/100)-Number(campaignResult.items[index]?.campaign_discount||0)}))
        const linesTotal=lineGross.reduce((sum:number,line:any)=>sum+Math.max(0,line.amount),0)
        const invoiceTotal=payments.reduce((sum:number,payment:any)=>sum+Number(payment.amount),0)
        const factor=linesTotal>0?Math.min(1,invoiceTotal/linesTotal):0
        try{
          await ensureAidTables()
          aidCheck=await checkAidCode({code:String(aid.reference||""),pin:String(aid.aid_pin||""),point,lines:lineGross.map((line:any)=>({...line,amount:line.amount*factor})),lock:true,today:String(data.vch_date||localDate()).slice(0,10)})
        }catch(error){
          if(error instanceof AidInputError)return NextResponse.json({error:error.message},{status:error.status})
          throw error
        }
        if(Number(aid.amount)>aidCheck.available+0.004)return NextResponse.json({error:`مبلغ القسيمة يتجاوز المتاح (${aidCheck.available.toFixed(2)}) — رصيد المستفيد أو قيمة الأصناف المسموحة في النشاط`},{status:400})
        aid.account_id=Number(aidCheck.activity.donor_account_id)
        aid.reference=`AID ******${String(aidCheck.participant.code).slice(-4)}`
        delete aid.aid_pin
      }
      // النقاط الذهبية (lib/loyalty.ts): عضو الفاتورة (loyalty_member_id) يكسب نقاطاً بعد الحفظ، ودفعة «النقاط الذهبية» تُفحص هنا
      // (رصيد بعد الانتهاء، أقل نقاط، أعلى نسبة من الفاتورة) مع قفل صف العضو، وحسابها حساب مصروف النقاط الذهبية في الإعدادات.
      const loyaltyMemberId=Number(data.loyalty_member_id)>0?Number(data.loyalty_member_id):0
      const loyaltyPayments=payments.filter((payment:any)=>payment.payment_method===LOYALTY_PAYMENT_METHOD)
      let loyaltyCheck:Awaited<ReturnType<typeof checkLoyaltyPayment>>|null=null
      if(loyaltyMemberId||loyaltyPayments.length)await ensureLoyaltyTables()
      if(loyaltyPayments.length){
        if(isReturn||isGift)return NextResponse.json({error:"الدفع بالنقاط الذهبية متاح لفواتير البيع فقط"},{status:400})
        if(loyaltyPayments.length>1)return NextResponse.json({error:"دفعة نقاط ذهبية واحدة فقط لكل فاتورة"},{status:400})
        if(!loyaltyMemberId)return NextResponse.json({error:"اختر عضو النقاط الذهبية قبل الدفع بالنقاط"},{status:400})
        const loyalty=loyaltyPayments[0]
        if(Number(loyalty.currency_id)!==Number(point.currency_id))return NextResponse.json({error:"الدفع بالنقاط يجب أن يكون بعملة نقطة البيع"},{status:400})
        try{
          loyaltyCheck=await checkLoyaltyPayment({memberId:loyaltyMemberId,amount:Number(loyalty.amount),invoiceTotal:payments.reduce((sum:number,payment:any)=>sum+Number(payment.amount),0)})
        }catch(error){
          if(error instanceof LoyaltyError)return NextResponse.json({error:error.message},{status:error.status})
          throw error
        }
        loyalty.account_id=Number(loyaltyCheck.settings.expense_account_id)
        loyalty.reference=`LOYALTY ${loyaltyCheck.member.card_number}`
      }else if(loyaltyMemberId){
        if(!(await sql`SELECT id FROM loyalty_members_tbl WHERE id=${loyaltyMemberId} AND status=1`)[0])return NextResponse.json({error:"عضو النقاط الذهبية غير موجود أو موقوف"},{status:400})
      }
      if(isReturn&&payments.some((payment:any)=>Number(payment.amount)>0&&!['cash','account'].includes(payment.payment_method)))return NextResponse.json({error:"المردودات متاحة نقداً أو على الذمة فقط"},{status:400})
      for(const payment of payments){if(!payment.account_id)return NextResponse.json({error:`لم يتم تعيين حساب لطريقة الدفع ${payment.payment_method}`},{status:400});if(payment.payment_method==="gift_card"){
        const gift=(await sql`SELECT * FROM pos_gift_cards_tbl WHERE code=${String(payment.reference||"").trim()} AND status=1 FOR UPDATE`)[0];if(!gift||Number(gift.currency_id)!==Number(point.currency_id)||Number(gift.balance)+.009<Number(payment.amount))return NextResponse.json({error:"بطاقة الهدية غير صالحة أو رصيدها غير كافٍ"},{status:400})
      }}
      // بطاقة الخصم: يُعاد فحص شروطها هنا (الكاشير يعرضها فقط) ويُحسب خصمها على مبلغ الفاتورة بعد الخصومات الأخرى شاملاً
      // الضريبة كما يراه الكاشير. يُقبل مبلغ الكاشير إن طابق الحساب (فرق تقريب ≤ 0.02) حتى يطابق الإجمالي دفعاته تماماً.
      let discountCardId:number|null=null,discountCardGross=0
      if(Number(data.discount_card_id)>0){
        if(isReturn||isGift)return NextResponse.json({error:"بطاقة الخصم متاحة لفواتير البيع فقط"},{status:400})
        await sql`SELECT id FROM pos_discount_cards_tbl WHERE id=${Number(data.discount_card_id)} FOR UPDATE`
        const [card]=await findDiscountCard({id:Number(data.discount_card_id)})
        if(!card)return NextResponse.json({error:"بطاقة الخصم غير موجودة"},{status:400})
        const invoiceGross=(itemNetSubtotal-totalInvoiceDiscount)*campaignTaxFactor
        const problem=discountCardProblem(card,{accountId:Number(data.pos_customer_id)||null,branchId:Number(point.branch_id),date:String(data.vch_date||discountCardDate()).slice(0,10),invoiceAmount:invoiceGross})
        if(problem)return NextResponse.json({error:problem},{status:400})
        const expected=discountCardAmount(card,invoiceGross),sent=Number(data.discount_card_amount)
        if(!Number.isFinite(sent)||Math.abs(sent-expected)>0.02)return NextResponse.json({error:"تغيّر مبلغ خصم البطاقة؛ أعد تطبيق البطاقة وحاول مرة أخرى"},{status:409})
        discountCardId=Number(card.id);discountCardGross=sent
        totalInvoiceDiscount+=discountCardGross/campaignTaxFactor
      }
      const vchType=isReturn?RETURN_SELL_VCH_TYPE:SALES_INVOICE_VCH_TYPE
      const vchBookId = Number(isReturn?(point.return_book_id||point.sales_book_id):point.sales_book_id) || null
      if (!vchBookId) return NextResponse.json({ error: "يجب تعيين دفتر افتراضي لفاتورة المبيعات" }, { status: 400 })
      const defaultSellingAccountId=Number(systemSettings.default_selling_account_id)||null
      // المردودات: حساب مردودات المبيعات من تعريف الصنف، وإن كان فارغاً فمن حسابات الأصناف في إعدادات النظام
      const returnAccountByProduct=new Map<number,number>()
      if(isReturn){const productIds=[...new Set(invoiceItems.map((item:any)=>Number(item.item_id||item.product_id)).filter((id:number)=>id>0))];if(productIds.length)for(const row of await sql`SELECT id,selling_returns_account_id FROM products WHERE id=ANY(${productIds}::int[])`)if(Number(row.selling_returns_account_id)>0)returnAccountByProduct.set(Number(row.id),Number(row.selling_returns_account_id))}
      timing.mark("prepare")
      const vchCode = await generateSalesVoucherCode(request.url, vchType, vchBookId, Number(point.branch_id) || null)
      if (!vchCode) return NextResponse.json({ error: "تعذر توليد رقم فاتورة المبيعات" }, { status: 400 })

      // مطابقة الإجمالي للدفعات: الكاشير يعرض الإجمالي من الأسعار الشاملة (مثلاً 9.50 − 5% = 9.025 ⇐ 9.03)، أما فاتورة المبيعات
      // فتفكّ الأسعار إلى صافٍ (4 خانات) ثم تضيف الضريبة ⇐ قد يخرج 9.02 فيُرفض الحفظ «مجموع الدفعات يجب أن يساوي إجمالي الفاتورة».
      // خصم الفاتورة (صافٍ) يُضبط بأقل قدر (حتى 0.05) ليطابق إجمالي الفاتورة ما عرضه الكاشير وقبضه بالضبط.
      let invoiceDiscountNet=Math.round(totalInvoiceDiscount*100)/100
      const paidTotal=Math.round(payments.filter((payment:any)=>Number(payment.amount)>0).reduce((sum:number,payment:any)=>sum+Math.round(Number(payment.amount)*100)/100,0)*100)/100
      if(paidTotal>0){
        const exempt=[2,3].includes(Number(data.vat_classification_id))
        const taxLines=invoiceItems.map((item:any)=>({quantity:Number(item.quantity??item.qnty??0),unitPrice:Number(item.unit_price||0),discountPercent:Number(item.discount_percent||0),discountAmount:Number(item.campaign_discount||0),vatRate:itemRates&&!exempt?itemRates.get(Number(item.product_id??item.item_id))??null:null}))
        const rawTotal=(discount:number)=>computeVoucherTax(taxLines,{discountType:"amount",discountValue:discount,vatPercent:exempt?0:taxRate,itemLevel:Boolean(itemRates)&&!exempt}).total
        const shown=(discount:number)=>Math.round(rawTotal(discount)*100)/100
        if(Math.abs(shown(invoiceDiscountNet)-paidTotal)>0.009){
          const perUnit=rawTotal(0)-rawTotal(1)
          if(perUnit>0){
            const target=Math.round(((rawTotal(0)-paidTotal)/perUnit)*10000)/10000
            const candidates=[0,1,-1,2,-2,3,-3].map((step)=>Math.round((target+step/10000)*10000)/10000).filter((value)=>value>=0)
            const fit=candidates.find((value)=>Math.abs(shown(value)-paidTotal)<0.005)
            if(fit!==undefined&&Math.abs(fit-totalInvoiceDiscount)<=0.05)invoiceDiscountNet=fit
          }
        }
      }
      const forwarded = new NextRequest(new URL("/api/sales-vouchers", request.url), {
        method: "POST",
        headers: request.headers,
        body: JSON.stringify({
          ...data,discount_type:"amount",discount_value:invoiceDiscountNet,campaign_discount_amount:Math.round(campaignResult.invoiceDiscount/campaignTaxFactor*100)/100,campaign_discount_id:campaignResult.campaignId,vch_type:vchType,vch_code:vchCode,vch_book_id:vchBookId,branch_id:Number(point.branch_id),rate:pointRate,
          currency_id:Number(point.currency_id),to_store_id:Number(point.main_warehouse_id),cash_account_id:Number(point.cash_account_id),
          tax_account_id:Number(point.tax_account_id)||null,vat_percent:taxRate,pos_payments:payments,
          items:invoiceItems.map((item:any)=>({...item,account_id:isReturn?(returnAccountByProduct.get(Number(item.item_id||item.product_id))||Number(point.return_account_id)||item.account_id):item.account_id||defaultSellingAccountId,warehouse_id:Number(point.main_warehouse_id),store_id:Number(point.main_warehouse_id)})),
        }),
      })
      const response=await createSalesVoucher(forwarded)
      if(!response.ok){const failure=await response.json();throw Object.assign(new Error(String(failure.error||"تعذر حفظ الفاتورة")),{status:response.status})}
      const saved=await response.clone().json()
      timing.mark("invoice")
      const receipt=!isReturn&&needsPosReceipt(payments)?await createPosReceipt(request,saved,point,userId,payments):null
      const returnPayment=isReturn?await createPosReturnPayment(request,saved,point,userId,payments):null
      timing.mark(isReturn?"payment_voucher":"receipt")
      // دفعات النقد في سجل الكاشير بعملاتها الفعلية: المستلم بكل عملة + الباقي المُرجَع بعملة النقطة (قد يكون سالباً)،
      // ومجموعها المقيّم = صافي النقد في الفاتورة؛ عكس الإلغاء (_session-payments) يعكسها كما هي
      if(drawerCash){
        await sql`DELETE FROM pos_sale_payments_tbl WHERE voucher_id=${Number(saved.id)} AND payment_method='cash'`
        const drawerRows=drawerCash.filter((row:any)=>Math.abs(Number(row.amount))>0.0001||Math.abs(Number(row.currency_amount))>0.0001)
        if(drawerRows.length){
          const values:unknown[]=[],p=(value:unknown)=>{values.push(value);return `$${values.length}`}
          await sql.unsafe(`INSERT INTO pos_sale_payments_tbl (voucher_id,payment_method,amount,account_id,reference,currency_id,currency_amount,exchange_rate) VALUES ${drawerRows.map((row:any)=>`(${p(Number(saved.id))},'cash',${p(Number(row.amount))},${p(Number(row.account_id||point.cash_account_id))},${p(String(row.reference||"")||null)},${p(Number(row.currency_id))},${p(Number(row.currency_amount))},${p(Number(row.exchange_rate||1))})`).join(",")}`,values)
        }
      }
      // بيانات جهاز الدفع لدفعة البطاقة (رقم الموافقة/الحركة/الجهاز) أو "manual" للإدخال اليدوي
      const cardMeta=payments.find((p:any)=>p.payment_method==="card"&&p.card_meta)?.card_meta
      // ربط الدفعات والسند بالنقطة والعهدة + سجل الكاشير + نقد العهدة وعملاتها: أمر واحد (CTEs) بدل 5-8 أوامر متتالية،
      // كل أمر رحلة شبكة مع قاعدة بعيدة. المعاملات مرقّمة يدوياً ($n) فتُستنتج أنواعها من أعمدة الجداول كما في الأوامر المنفردة.
      {
        const sessionId=session?Number(session.id):null,savedId=Number(saved.id),values:unknown[]=[]
        const p=(value:unknown)=>{values.push(value);return `$${values.length}`}
        const parts=[
          `link_payments AS (UPDATE pos_sale_payments_tbl SET pos_point_id=${p(pointId)},session_id=${p(sessionId)}${cardMeta?`,card_entry=CASE WHEN payment_method='card' THEN ${p(cardMeta.entry)} ELSE card_entry END,pinpad_machine_id=CASE WHEN payment_method='card' THEN ${p(cardMeta.machine??null)}::int ELSE pinpad_machine_id END,card_auth_code=CASE WHEN payment_method='card' THEN ${p(cardMeta.auth??null)} ELSE card_auth_code END,card_trans_id=CASE WHEN payment_method='card' THEN ${p(cardMeta.trans??null)} ELSE card_trans_id END,card_terminal_id=CASE WHEN payment_method='card' THEN ${p(cardMeta.terminal??null)} ELSE card_terminal_id END,card_merchant=CASE WHEN payment_method='card' THEN ${p(cardMeta.merchant??null)} ELSE card_merchant END`:""} WHERE voucher_id=${p(savedId)} RETURNING 1)`,
          `link_header AS (UPDATE voucher_header_tbl SET pos_session_id=${p(sessionId)},shift_guid=${p(session?String(session.shift_guid):null)}::uuid,campaign_discount_amount=${p(Math.round(campaignResult.invoiceDiscount/campaignTaxFactor*100)/100)},campaign_discount_id=${p(campaignResult.campaignId||null)}${discountCardId?`,discount_card_id=${p(discountCardId)},discount_card_amount=${p(discountCardGross)}`:""} WHERE id=${p(savedId)} RETURNING 1)`,
        ]
        if(session){
          parts.push(`cashier_log AS (INSERT INTO pos_cashier_log_tbl(pos_point_id,session_id,user_id,movement_type,transaction_no,notes) VALUES(${p(pointId)},${p(sessionId)},${p(Number(userId))},${p(String(data.cashier_action||"حفظ فاتورة"))},${p(String(saved.vch_code||""))},${p(String(data.note||""))}) RETURNING 1)`)
          const cashAmount=payments.filter((row:any)=>row.payment_method==="cash").reduce((sum:number,row:any)=>sum+Number(row.amount||0),0)
          if(cashAmount>0){
            parts.push(`session_cash AS (UPDATE pos_sessions_tbl SET expected_cash=expected_cash+${p(isReturn?-cashAmount:cashAmount)},updated_at=NOW() WHERE id=${p(sessionId)} RETURNING 1)`)
            parts.push(`cash_movement AS (INSERT INTO pos_cash_movements_tbl(session_id,movement_type,amount,reference,note,user_id) VALUES(${p(sessionId)},${p(isReturn?"refund":"sale")},${p(cashAmount)},${p(String(saved.vch_code||""))},${p(isReturn?"مردود نقدي":"بيع نقدي")},${p(userId)}) RETURNING 1)`)
          }
          // نقد العهدة بكل عملة — صف واحد لكل عملة (ON CONFLICT لا يحدّث نفس الصف مرتين في أمر واحد)، والسعر من أول دفعة بها كما كان
          const byCurrency=new Map<number,{delta:number;rate:number}>()
          for(const payment of (drawerCash??payments.filter((row:any)=>row.payment_method==="cash"&&Number(row.amount)>0)).filter((row:any)=>Number(row.currency_amount??row.amount)!==0)){
            const currencyId=Number(payment.currency_id||point.currency_id),original=Number(payment.currency_amount??payment.amount),current=byCurrency.get(currencyId)
            const delta=(current?.delta||0)+(isReturn?-original:original)
            byCurrency.set(currencyId,{delta:Math.round(delta*1e6)/1e6,rate:current?.rate??Number(payment.exchange_rate||1)})
          }
          if(byCurrency.size)parts.push(`session_currencies AS (INSERT INTO pos_session_currencies_tbl(session_id,currency_id,opening_amount,expected_amount,rate_to_point) VALUES ${[...byCurrency].map(([currencyId,row])=>`(${p(sessionId)},${p(currencyId)},0,${p(row.delta)},${p(row.rate)})`).join(",")} ON CONFLICT(session_id,currency_id) DO UPDATE SET expected_amount=pos_session_currencies_tbl.expected_amount+EXCLUDED.expected_amount RETURNING 1)`)
        }
        await sql.unsafe(`WITH ${parts.join(",\n")} SELECT 1`,values)
      }
      for(const payment of payments.filter((p:any)=>p.payment_method==="cheque")){
        if(receipt) continue
        await sql`
          INSERT INTO cheques_tbl (
            voucher_id,cheq_type,bank_account,cheq_num,bank_id,branch_id,amount,currency_id,rate,
            received_date,trans_date,due_date,cheq_owner_name,customer_id,rec_cheq_account_id,
            current_account_id,status_id,manual_insert,is_printed,order_no
          ) VALUES (
            ${Number(saved.id)},${isReturn?2:1},${String(payment.cheque_account||"").trim()},${String(payment.reference||"").trim()},${Number(payment.bank_id)},${Number(payment.branch_id)},${Number(payment.currency_amount??payment.amount)},
            ${Number(payment.currency_id||point.currency_id)},${Number(availableCurrencies.find(row=>row.currency_id===Number(payment.currency_id||point.currency_id))?.exchange_rate??1)},${data.vch_date||localDate()},
            ${data.vch_date||localDate()},${payment.due_date||data.vch_date||null},
            ${String(data.customer_name||"")},${Number(data.account_id)||null},${Number(point.cheque_account_id)},
            ${Number(point.cheque_account_id)},1,1,0,1
          )
        `
      }
      for(const payment of payments.filter((p:any)=>p.payment_method==="gift_card"))await sql`UPDATE pos_gift_cards_tbl SET balance=balance-${Number(payment.amount)},updated_at=NOW() WHERE code=${String(payment.reference||"").trim()}`
      if(aidCheck){
        const aidAmount=payments.find((p:any)=>p.payment_method==="aid_voucher")?.amount
        await redeemAidVoucher({checked:aidCheck,amount:Number(aidAmount),voucherId:Number(saved.id),pointId:Number(pointId),clientSaleId,userId:Number(userId)||null})
      }
      let loyaltyResult:{member_id:number;earned:number;redeemed:number;balance:number;card_number:string}|null=null
      if(loyaltyMemberId){
        await sql`UPDATE voucher_header_tbl SET loyalty_member_id=${loyaltyMemberId} WHERE id=${Number(saved.id)}`
        if(loyaltyCheck)await redeemLoyaltyPoints({memberId:loyaltyMemberId,points:loyaltyCheck.points,amount:loyaltyCheck.amount,voucherId:Number(saved.id),clientSaleId,branchId:Number(point.branch_id)||null,userId:Number(userId)||null})
        const earned=await syncVoucherEarn(Number(saved.id),{userId:Number(userId)||null})
        const memberRow=(await sql`SELECT points_balance::float8 b, card_number FROM loyalty_members_tbl WHERE id=${loyaltyMemberId}`)[0] as any
        const balance=Number(memberRow?.b||0)
        loyaltyResult={member_id:loyaltyMemberId,earned,redeemed:loyaltyCheck?.points||0,balance,card_number:String(memberRow?.card_number||"")}
        await queueLoyaltySms(loyaltyMemberId,earned,Number(saved.id),String(userId))
      }
      // طلب أونلاين من المتجر حُمّل في هذه الفاتورة (lib/pos-online-orders.ts) ⇐ «تم التسليم» ويُربط بالفاتورة
      if(Number(data.online_order_id)>0&&!isReturn){
        await sql`UPDATE pos_online_orders_tbl SET status='done',voucher_id=${Number(saved.id)},handled_by=${String(userId)},handled_at=NOW(),updated_at=NOW() WHERE id=${Number(data.online_order_id)} AND point_id=${Number(pointId)} AND status IN ('pending','accepted','ready')`
      }
      timing.mark("finalize")
      const result=NextResponse.json({...saved,loyalty:loyaltyResult,pos_receipt_voucher_id:receipt?Number(receipt.id):null,receipt_vch_code:receipt?.vch_code||null,pos_receipts:receipt?.receipts?.map((row:any)=>({id:Number(row.id),vch_code:row.vch_code,currency_id:Number(row.currency_id),rate:Number(row.rate),amount:Number(row.amount)}))||[],pos_payment_voucher_id:returnPayment?Number(returnPayment.id):null,payment_vch_code:returnPayment?.vch_code||null,pos_payment_vouchers:returnPayment?.payments?.map((row:any)=>({id:Number(row.id),vch_code:row.vch_code,currency_id:Number(row.currency_id),rate:Number(row.rate),amount:Number(row.amount)}))||[]},{status:201})
      timing.report(result,String(saved.vch_code||""),pointId)
      return result
}

/** مراحل حفظ البيع بالمللي ثانية: ترويسة Server-Timing (تبويب Network بالمتصفح) + سجل الخادم إن تجاوز الحفظ 1.5 ثانية. */
function saleTimer(){
  const start=Date.now();let last=start;const stages:[string,number][]=[]
  return {
    mark(name:string){const now=Date.now();stages.push([name,now-last]);last=now},
    report(response:Response,code:string,pointId:number|null){
      const total=Date.now()-start
      try{response.headers.set("Server-Timing",[...stages.map(([name,ms])=>`${name};dur=${ms}`),`total;dur=${total}`].join(", "))}catch{/* ignore */}
      if(total>1500)console.warn(`[pos-sale] slow save ${code} (point ${pointId}): ${total}ms — ${stages.map(([name,ms])=>`${name} ${ms}ms`).join(", ")}`)
    },
  }
}

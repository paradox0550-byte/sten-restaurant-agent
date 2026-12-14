// ReMarked PurchasesApi v1.1.0: read-only staging adapter.
// No database writes, no guest data, no implicit tenant or point selection.
const ENDPOINT = 'https://app.remarked.ru/api/v1/api';
const datePattern = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/;
function validDate(value) {
  if (typeof value !== 'string' || !datePattern.test(value)) return false;
  const iso = value.replace(' ', 'T') + 'Z';
  const d = new Date(iso);
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0,19) === iso.slice(0,19);
}
function fail(code) { throw new Error('REMARKED_' + code); }
function str(v) { return typeof v === 'string' ? v : ''; }
function money(v) {
  if (typeof v !== 'string' || !/^-?\d+\.\d{2}$/.test(v)) fail('INVALID_MONEY');
  const cents = Number(v.replace('.', ''));
  if (!Number.isSafeInteger(cents)) fail('INVALID_MONEY');
  return cents;
}
function itemView(item, depth = 0) {
  if (!item || depth > 1 || !str(item.id) || !['dish','modifier'].includes(item.type)) fail('INVALID_ITEM');
  if (typeof item.count !== 'string' || !/^-?\d+(\.\d+)?$/.test(item.count) || !Number.isFinite(Number(item.count))) fail('INVALID_QUANTITY');
  if (item.modifiers !== undefined && !Array.isArray(item.modifiers)) fail('INVALID_MODIFIERS');
  const modifiers = (item.modifiers || []).map(x => itemView(x, depth + 1));
  if (modifiers.some(x => x.type !== 'modifier') || (item.type === 'modifier' && modifiers.length)) fail('INVALID_MODIFIERS');
  return { id:item.id, type:item.type, code:str(item.code), name:str(item.name), count:item.count,
    sumCents:money(item.sum), discountCents:money(item.discount_sum), increaseCents:money(item.increase_sum),
    totalCents:money(item.total), modifiers };
}
function receiptView(raw, point, from, to) {
  if (!raw || !str(raw.id) || !str(raw.provider) || raw.point !== String(point)) fail('POINT_OR_RECEIPT_MISMATCH');
  if (!validDate(raw.date) || raw.date < from || raw.date >= to || !Array.isArray(raw.items)) fail('INVALID_RECEIPT');
  return { id:raw.id, point:raw.point, provider:raw.provider, date:raw.date, orderType:str(raw.order_type),
    orderSumCents:money(raw.order_sum), discountCents:money(raw.discount_sum), increaseCents:money(raw.increase_sum),
    items:raw.items.map(x => itemView(x)) };
}
export async function readRemarkedPurchases({token, point, from, to, limit=500, maxPages=100, fetchImpl=globalThis.fetch}={}) {
  if (typeof token !== 'string' || !token.trim()) fail('TOKEN_REQUIRED');
  if (!Number.isSafeInteger(point) || point <= 0) fail('POINT_REQUIRED');
  if (!validDate(from) || !validDate(to) || from >= to) fail('INVALID_PERIOD');
  if (!Number.isInteger(limit) || limit < 1 || limit > 500 || !Number.isInteger(maxPages) || maxPages < 1 || maxPages > 1000) fail('INVALID_PAGING');
  const receipts = new Map();
  for (let page=0;page<maxPages;page++) {
    const id=page+1;
    let response, body;
    try {
      response=await fetchImpl(ENDPOINT,{method:'POST',headers:{'Content-Type':'application/json'},redirect:'error',signal:AbortSignal.timeout(30000),
        body:JSON.stringify({jsonrpc:'2.0',id,method:'PurchasesApi.GetPurchasesData',
          params:{token,point,from,to,order:'ASC',limit,offset:page*limit,with_items:true}})});
      if (response.status===401) fail('UNAUTHORIZED');
      if (!response.ok) fail('HTTP_ERROR');
      body=await response.json();
    } catch (e) {
      // Never forward upstream response text, request body, or credentials.
      if (e instanceof Error && ['REMARKED_UNAUTHORIZED','REMARKED_HTTP_ERROR'].includes(e.message)) throw new Error(e.message);
      fail('TRANSPORT_ERROR');
    }
    if (body?.error?.code === 401) fail('UNAUTHORIZED');
    if (body?.jsonrpc !== '2.0' || body.id !== id || body.error || body?.result?.status !== 'ok' || !Array.isArray(body.result.data) || body.result.data.length > limit) fail('INVALID_RESPONSE');
    for (const raw of body.result.data) {
      const row=receiptView(raw,point,from,to);
      // Repeated rows across offset pages indicate unstable pagination; abort rather than undercount.
      if (receipts.has(row.id)) fail('DUPLICATE_RECEIPT');
      receipts.set(row.id,row);
    }
    if (body.result.data.length < limit) return [...receipts.values()];
  }
  fail('PAGE_LIMIT_REACHED');
}
// Explicit mapping by [provider, code]. Rules are reviewed by the tenant operator.
// Read-only quantities for reconciliation. No recipe or packaging assumptions.
export function previewRemarkedSales(receipts, mapping = new Map()) {
  const quantities = new Map(), review = [];
  let revenueCents=0;
  for (const receipt of receipts) {
    revenueCents += receipt.orderSumCents - receipt.discountCents + receipt.increaseCents;
    const flat = receipt.items.flatMap(x=>[x,...x.modifiers]);
    const gross = flat.reduce((s,x)=>s+x.sumCents,0);
    const invalid = flat.some(x=>Number(x.count)<=0 || x.sumCents<0 || x.totalCents<0 || x.totalCents!==x.sumCents-x.discountCents+x.increaseCents);
    if (!receipt.items.length || invalid || gross!==receipt.orderSumCents || receipt.orderSumCents<0 || receipt.orderSumCents-receipt.discountCents+receipt.increaseCents<0) {
      review.push({receiptId:receipt.id,reason:'RECEIPT_REQUIRES_RECONCILIATION'}); continue;
    }
    for (const line of receipt.items) {
      const rule=mapping.get(JSON.stringify([receipt.provider,line.code]));
      const reason = !line.code ? 'MISSING_CODE' : line.type !== 'dish' ? 'ORPHAN_MODIFIER' : line.modifiers.length ? 'MODIFIERS_REQUIRE_REVIEW' : !rule ? 'UNMAPPED_CODE' : rule.action==='exclude' ? null : rule.action!=='map' || typeof rule.menuId!=='string' || !rule.menuId ? 'INVALID_MAPPING' : null;
      if (reason) { review.push({receiptId:receipt.id,lineId:line.id,code:line.code,reason}); continue; }
      if (rule.action==='exclude') continue;
      quantities.set(rule.menuId,(quantities.get(rule.menuId)||0)+Number(line.count));
    }
  }
  return {receiptCount:receipts.length,revenueCents,quantities:[...quantities].map(([menuId,count])=>({menuId,count})),review,readyForPosting:false};
}

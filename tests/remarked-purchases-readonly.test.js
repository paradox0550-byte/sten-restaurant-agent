import test from 'node:test';
import assert from 'node:assert/strict';
import {readRemarkedPurchases,previewRemarkedSales} from '../src/integrations/remarked/purchases-readonly.js';
const options={token:'fixture-only',point:42,from:'2026-01-01 00:00:00',to:'2026-01-02 00:00:00',limit:1};
const item={id:'line-1',type:'dish',code:'0007',name:'Fixture drink',count:'2.00',sum:'500.00',discount_sum:'0.00',increase_sum:'0.00',total:'500.00',modifiers:[]};
const receipt={id:'r1',point:'42',provider:'fixture',date:'2026-01-01 12:00:00',order_type:'sales',order_sum:'500.00',discount_sum:'20.00',increase_sum:'0.00',guest:{phone:'private-fixture'},items:[item]};
const mock=(pages)=>async (url,req)=>{
  const body=JSON.parse(req.body);
  assert.equal(url,'https://app.remarked.ru/api/v1/api');
  assert.equal(body.method,'PurchasesApi.GetPurchasesData');
  assert.equal(body.params.point,42);assert.equal(body.params.with_items,true);
  return {ok:true,status:200,json:async()=>({jsonrpc:'2.0',id:body.id,result:{status:'ok',data:pages[body.params.offset]||[]}})};
};
test('pagination, receipt discounts, privacy and explicit mapping',async()=>{
  const rows=await readRemarkedPurchases({...options,fetchImpl:mock([[receipt],[]])});
  assert.equal(rows.length,1);assert.equal('guest' in rows[0],false);
  const out=previewRemarkedSales(rows,new Map([[JSON.stringify(['fixture','0007']),{action:'map',menuId:'coffee-s'}]]));
  assert.equal(out.revenueCents,48000);assert.deepEqual(out.quantities,[{menuId:'coffee-s',count:2}]);assert.equal(out.readyForPosting,false);
});
test('refuses other point and duplicate pages',async()=>{
  await assert.rejects(readRemarkedPurchases({...options,fetchImpl:mock([[{...receipt,point:'43'}]])}),/POINT_OR_RECEIPT_MISMATCH/);
  await assert.rejects(readRemarkedPurchases({...options,fetchImpl:mock([[receipt],[receipt]])}),/DUPLICATE_RECEIPT/);
});
test('requires a point; does not leak token in transport errors',async()=>{
  await assert.rejects(readRemarkedPurchases({...options,point:undefined}),/POINT_REQUIRED/);
  await assert.rejects(readRemarkedPurchases({...options,fetchImpl:async()=>{throw new Error('fixture-only')}}),/^Error: REMARKED_TRANSPORT_ERROR$/);
});
test('unknown code and modifiers remain unposted',async()=>{
  const rows=await readRemarkedPurchases({...options,fetchImpl:mock([[receipt],[]])});
  assert.equal(previewRemarkedSales(rows).review[0].reason,'UNMAPPED_CODE');
  rows[0].items[0].modifiers=[{...rows[0].items[0],type:'modifier',sumCents:0,totalCents:0,modifiers:[]}];
  const out=previewRemarkedSales(rows,new Map([[JSON.stringify(['fixture','0007']),{action:'map',menuId:'coffee-s'}]]));
  assert.equal(out.review[0].reason,'MODIFIERS_REQUIRE_REVIEW');assert.equal(out.quantities.length,0);
});

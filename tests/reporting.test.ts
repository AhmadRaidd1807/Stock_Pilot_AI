import test from "node:test";
import assert from "node:assert/strict";
import { reportResources, customReportRange, analyticsReason, jakartaDate, periodRange, reportCsv, loadReportPages, buildForecastSeries } from "../src/lib/reporting.ts";

test("Jakarta calendar and inclusive period cross UTC boundary", () => {
  const instant = new Date("2026-12-26T17:30:00Z");
  assert.equal(jakartaDate(instant), "2026-12-27");
  assert.deepEqual(periodRange("7", instant), {start:"2026-12-21",end:"2026-12-27"});
});
test("CSV quotes headers and blocks formula injection", () => {
  const csv=reportCsv([{name:"  =1+1",note:'a"b',negative:-2}]);
  assert.match(csv,/"'  =1\+1"/); assert.match(csv,/"a""b"/); assert.match(csv,/"-2"/);
});
test("all pages collected, duplicate and changing counts rejected", async () => {
  const signal=new AbortController().signal;
  const data=Array.from({length:101},(_,i)=>({id:String(i)}));
  const rows=await loadReportPages(async (offset,limit)=>({items:data.slice(offset,offset+limit),total:101,offset,limit}),signal);
  assert.equal(rows.length,101);
  await assert.rejects(loadReportPages(async (offset,limit)=>({items:offset ? [{id:'0'}] : data.slice(0,100),total:101,offset,limit}),signal),/duplikat/);
  await assert.rejects(loadReportPages(async (offset,limit)=>({items:data.slice(offset,offset+limit),total:offset?102:101,offset,limit}),signal),/berubah/);
});
test("oversized results fail without exporting partial data", async () => {
  await assert.rejects(loadReportPages(async (offset,limit)=>({items:[],total:2001,offset,limit}),new AbortController().signal),/melebihi/);
});

test("forecast chart adds no dummy line without eligibility", () => {
  const history=[{day:"2026-12-26",qty:3}];
  assert.equal(buildForecastSeries(history,"2026-12-26",null,7,false).length,1);
  assert.equal(buildForecastSeries(history,"2026-12-26","NaN",7,true).length,1);
  const actual=buildForecastSeries(history,"2026-12-26","2.50",2,true);
  assert.deepEqual(actual.slice(1),[{day:"2026-12-27",recorded:null,forecast:2.5},{day:"2026-12-28",recorded:null,forecast:2.5}]);
});


test("custom date range validates actual calendar dates and ordering", () => {
  assert.deepEqual(customReportRange("2024-02-29","2024-03-01"),{start:"2024-02-29",end:"2024-03-01"});
  assert.throws(()=>customReportRange("2025-02-29","2025-03-01"),/tidak valid/);
  assert.throws(()=>customReportRange("2026-03-01","2026-02-28"),/tidak valid/);
  assert.throws(()=>customReportRange("","2026-02-28"),/tidak valid/);
});
test("reason codes are explained without exposing unknown codes", () => {
  assert.match(analyticsReason("coverage_unverified"),/riwayat/);
  assert.ok(!analyticsReason("internal_technical_code").includes("internal_technical_code"));
});

test("only dependent report sources are loaded", () => {
  assert.deepEqual(reportResources("Persediaan",false),["products","suppliers"]);
  assert.deepEqual(reportResources("Pergerakan stok",false),["products","stock-movements","suppliers"]);
  assert.deepEqual(reportResources("Pendapatan tercatat",false),["products","sales","suppliers"]);
  assert.deepEqual(reportResources("Kedaluwarsa",true),["suppliers"]);
});

test("cancelled request suppresses even a complete final page", async () => {
  const controller=new AbortController();
  await assert.rejects(loadReportPages(async (offset,limit)=>{
    controller.abort();
    return {items:[{id:"old-role"}],total:1,offset,limit};
  },controller.signal),{name:"AbortError"});
});

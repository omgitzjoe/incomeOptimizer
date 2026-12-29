import test from 'node:test';
import assert from 'node:assert/strict';
import {monthStatementHtml} from '../frontend/src/printableHtml.ts';
const report={month:'2026-12',start:'2026-12-01',end:'2026-12-28',partial:true,gross:'1234.50',net:'1199.50',business_expenses:'35.00',income:[{kind:'gig',label:'<script>alert("test")</script>',amount:'1234.50'}],expenses:[{kind:'work',label:'Repairs & supplies',amount:'35.00'}],recorded_expenses:'35.00',work_miles:null,total_miles:null,mileage_missing:true};
test('native printable report includes figures, warning, disclaimer, escaped source names and no external resources',()=>{
 const html=monthStatementHtml(report);
 assert.ok(html.includes('$1,234.50'));assert.ok(html.includes('$1,199.50'));
 assert.ok(html.includes('Partial month'));assert.ok(html.includes('$0 vehicle deduction'));
 assert.ok(html.includes('Repairs &amp; supplies'));assert.ok(html.includes('&lt;script&gt;alert(&quot;test&quot;)&lt;/script&gt;'));
 assert.ok(!html.includes('<script>'));assert.ok(!html.includes('https://'));assert.ok(html.includes('not an official form'));
 assert.ok(!html.includes('Recorded mileage'));
});

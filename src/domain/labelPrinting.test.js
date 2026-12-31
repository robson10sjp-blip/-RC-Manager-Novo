import test from "node:test";
import assert from "node:assert/strict";
import { buildCPCL, normalizeLabel, labelText, validateQuantity, createPrinter } from "./labelPrinting.js";
const item = {name:"Calça Jeans Feminina",size:"40",color:"Azul",salePrice:159.9,code:"RC-001"};
test("CPCL 50x40, code and price, one label per command", () => {
  const job=buildCPCL(item);
  assert.match(job,/^! 0 200 200 320 1\r\nPAGE-WIDTH 400/);
  assert.match(job,/Calca Jeans Feminina/);
  assert.match(job,/R\$ 159,90/);
  assert.match(job,/MA,RC-001\r\nENDQR/);
  assert.match(job,/FORM\r\nPRINT\r\n$/);
});
test("rejects invalid price, code and injected printer commands",()=>{
  assert.throws(()=>normalizeLabel({...item,code:"A\r\nPRINT"}));
  assert.throws(()=>normalizeLabel({...item,code:""}));
  assert.throws(()=>normalizeLabel({...item,salePrice:""}));
  assert.throws(()=>normalizeLabel({...item,salePrice:-1}));
  assert.equal(buildCPCL({...item,name:"A\r\nPRINT"}).split("\r\n").filter(x=>x==="PRINT").length,1);
});
test("long label text is bounded",()=>{
  const d=labelText({...item,name:"Nome ".repeat(40),size:"X".repeat(40),color:"Y".repeat(100)});
  assert.ok(d.nameLines.every(x=>x.length<=30));assert.ok(d.sizeLine.length<=20);assert.ok(d.colorLine.length<=23);
});
test("quantity must be whole and capped",()=>{
  for(const q of [0,-1,101,1.5,""]) assert.throws(()=>validateQuantity(q));
  assert.equal(validateQuantity("100"),100);
});
test("writes complete jobs in <=20-byte ordered Bluetooth chunks",async()=>{
  const chunks=[];
  const gatt={connected:false,async connect(){this.connected=true;return this},disconnect(){this.connected=false},async getPrimaryService(){return {getCharacteristic:async()=>({properties:{write:true},writeValueWithResponse:async x=>chunks.push(x)})}}};
  const printer=createPrinter({requestDevice:async()=>({name:"PT-260",gatt})},async()=>{});
  await printer.connect();assert.equal(printer.connected(),true);
  const progress=[]; assert.equal(await printer.print(item,2,(n)=>progress.push(n)),2);
  assert.deepEqual(progress,[1,2]);assert.ok(chunks.every(x=>x.length<=20));
  assert.equal(Buffer.concat(chunks).toString(),buildCPCL(item)+buildCPCL(item));
  printer.disconnect();assert.equal(printer.connected(),false);
});

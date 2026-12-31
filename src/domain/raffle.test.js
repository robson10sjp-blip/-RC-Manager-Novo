import test from "node:test";
import assert from "node:assert/strict";
import { raffleCity, raffleTicketForSale, formatRaffleNumber, raffleCandidates, chooseRaffleWinner } from "./raffle.js";

const campaign = {status:"open", startedAt:"2027-01-01T00:00:00Z", nextNumber:42};
const sale = {createdAt:"2027-01-02T00:00:00Z",sale:{tripCity:"Floresta do Araguaia - PA",total:1}};
test("uma venda nova gera um número, independentemente do valor",()=>{
  assert.equal(raffleTicketForSale(sale,campaign).raffleNumber,42);
  assert.deepEqual(raffleTicketForSale({...sale,sale:{...sale.sale,total:1000}},campaign),raffleTicketForSale(sale,campaign));
  assert.equal(formatRaffleNumber(42),"000042");
});
test("vendas antigas, cidades não reconhecidas e campanhas encerradas não participam",()=>{
  assert.equal(raffleTicketForSale({...sale,createdAt:"2026-12-31T23:59:59Z"},campaign),null);
  assert.equal(raffleTicketForSale(sale,{...campaign,status:"closed"}),null);
  assert.equal(raffleTicketForSale(sale,null),null);
  assert.equal(raffleTicketForSale({...sale,sale:{tripCity:"Outra"}},campaign),null);
  assert.equal(raffleCity("floresta araguaia").key,"floresta-do-araguaia");
});
test("sorteio só inclui os números da cidade e usa seleção aleatória sem viés",()=>{
  const records=[{id:"1",raffleCityKey:"rio-maria",raffleNumber:1},{id:"2",raffleCityKey:"xinguara",raffleNumber:1},{id:"3",raffleCityKey:"rio-maria",raffleNumber:2},{id:"4"}];
  const candidates=raffleCandidates(records,"rio-maria");
  assert.deepEqual(candidates.map(x=>x.id),["1","3"]);
  assert.equal(chooseRaffleWinner(candidates,{getRandomValues:a=>{a[0]=1;}}).id,"3");
  assert.throws(()=>chooseRaffleWinner([]));
});

import test from "node:test";
import assert from "node:assert/strict";
import { photoFieldsToForm, findPhotoDuplicates, findClientMatches, duplicateDecisionKey } from "./clientPhoto.js";
test("photo creates editable form with canonical city and applies default DDD",()=>{
  const {form,warnings}=photoFieldsToForm({name:"cliente de exemplo",city:"Xinguara PA",phone:"99999-9999",street:"Rua de teste",notes:"Referência",seller:"Vendedor"});
  assert.equal(form.name,"Cliente de Exemplo"); assert.equal(form.city,"Xinguara – PA"); assert.equal(form.phone,"99999-9999"); assert.equal(form.totalDebt,""); assert.ok(form.notes.includes("Vendedor: Vendedor")); assert.equal(form.phoneDdd,"094"); assert.ok(!warnings.some(w=>w.includes("telefone")));
});
test("unknown city stays blank rather than guessing; duplicates detected by normalized name even across cities",()=>{
  const {form,warnings}=photoFieldsToForm({name:"Pessoa Teste",city:"Cidade desconhecida"}); assert.equal(form.city,""); assert.ok(warnings.some(w=>w.includes("cidade")));
  assert.equal(findPhotoDuplicates({name:"Pessoa Teste",city:"Xinguara PA",cpf:"",phone:""},[{name:"PESSOA  TESTE",city:"Xinguara – PA"},{name:"Pessoa Teste",city:"Rio Maria – PA"}]).length,2);
});

test("matches exact CPF, exact or DDD-less phone, and near name without conflating different cities", () => {
  const form={name:"Maria Ferreira de Lima",city:"Xinguara PA",phone:"99999-9999",cpf:"123.456.789-00"};
  const clients=[
    {id:"cpf",name:"Outra Pessoa",city:"Rio Maria PA",cpf:"12345678900"},
    {id:"phone",name:"Outros Dados",phone:"94999999999"},
    {id:"name",name:"MARIA FERREIRA DE LIMA",city:"Rio Maria PA"},
    {id:"typo",name:"Maria Ferreia de Lima",city:"Xinguara PA"},
    {id:"different",name:"Maria Ferreia de Lima",city:"Rio Maria PA"},
  ];
  const matches=findClientMatches(form,clients);
  assert.equal(matches[0].client.id,"cpf"); assert.equal(matches[0].sameCpf,true);
  assert.deepEqual(new Set(matches.map(m=>m.client.id)),new Set(["cpf","phone","name","typo"]));
  assert.ok(matches.find(m=>m.client.id==="phone").reasons.includes("Telefone coincide sem DDD"));
  assert.ok(matches.find(m=>m.client.id==="name").reasons.includes("Mesmo nome"));
  assert.notEqual(duplicateDecisionKey(form,matches),duplicateDecisionKey({...form,phone:"94999999998"},matches));
  assert.notEqual(duplicateDecisionKey(form,matches),duplicateDecisionKey(form,matches.slice(1)));
});
test("empty fields never match empty old records; country code phone and accents normalize",()=>{
  assert.equal(findClientMatches({name:"",cpf:"",phone:""},[{name:"",cpf:"",phone:""}]).length,0);
  const matches=findClientMatches({name:"JOSÉ DA SILVA",phone:"+55 (94) 99999-9999"},[{id:"a",name:"Jose da Silva",phone:"94999999999"}]);
  assert.equal(matches.length,1); assert.ok(matches[0].reasons.includes("Telefone idêntico")); assert.equal(matches[0].sameName,true);
});

test("photo preserves explicit DDD and warns if number is incomplete", () => {
  const full=photoFieldsToForm({phone:"+55 11 99999-1234"});
  assert.equal(full.form.phoneDdd,"011");
  assert.equal(full.form.phone,"99999-1234");
  assert.equal(photoFieldsToForm({phone:"12345"}).warnings.some(w=>w.includes("telefone")),true);
});
test("duplicate detection uses the selected DDD and still matches legacy local numbers", () => {
  const form={name:"",phoneDdd:"094",phone:"99999-1234"};
  const clients=[{id:"a",phone:"(94) 99999-1234"},{id:"b",phone:"(11) 99999-1234"},{id:"c",phone:"99999-1234"},{id:"d",phone:"094999991234"}];
  const matches=findClientMatches(form,clients);
  assert.deepEqual(new Set(matches.map(m=>m.client.id)),new Set(["a","c","d"]));
  assert.ok(matches.find(m=>m.client.id==="a").reasons.includes("Telefone idêntico"));
  assert.notEqual(duplicateDecisionKey(form,matches),duplicateDecisionKey({...form,phoneDdd:"011"},matches));
});

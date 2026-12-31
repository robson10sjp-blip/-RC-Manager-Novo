import test from "node:test";
import assert from "node:assert/strict";
import { photoFieldsToForm, findPhotoDuplicates } from "./clientPhoto.js";
test("photo creates editable form with canonical city and preserves incomplete phone",()=>{
  const {form,warnings}=photoFieldsToForm({name:"cliente de exemplo",city:"Xinguara PA",phone:"99999-9999",street:"Rua de teste",notes:"Referência",seller:"Vendedor"});
  assert.equal(form.name,"Cliente de Exemplo"); assert.equal(form.city,"Xinguara – PA"); assert.equal(form.phone,"99999-9999"); assert.equal(form.totalDebt,""); assert.ok(form.notes.includes("Vendedor: Vendedor")); assert.ok(warnings.some(w=>w.includes("DDD")));
});
test("unknown city stays blank rather than guessing; duplicates detected by normalized name and city",()=>{
  const {form,warnings}=photoFieldsToForm({name:"Pessoa Teste",city:"Cidade desconhecida"}); assert.equal(form.city,""); assert.ok(warnings.some(w=>w.includes("cidade")));
  assert.equal(findPhotoDuplicates({name:"Pessoa Teste",city:"Xinguara PA",cpf:"",phone:""},[{name:"PESSOA  TESTE",city:"Xinguara – PA"},{name:"Pessoa Teste",city:"Rio Maria – PA"}]).length,1);
});

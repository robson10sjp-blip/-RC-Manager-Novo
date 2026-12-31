import test from "node:test";
import assert from "node:assert/strict";
import { handleClientPhoto, normalizePhotoResponse, validatePhotoBody } from "./clientPhoto.js";
import { createMemoryStore } from "./rateLimit.js";
const image = "data:image/jpeg;base64," + Buffer.from([255,216,255,224,0,1]).toString("base64");
const req = (body, token = "token", method = "POST") => new Request("https://example.test/.netlify/functions/client-photo", { method, headers: token ? {authorization: "Bearer " + token} : {}, ...(method === "POST" ? {body: JSON.stringify(body)} : {}) });
const deps = (overrides = {}) => ({ env: {CLIENT_PHOTO_ALLOWED_EMAIL:"owner@example.test", VITE_FIREBASE_PROJECT_ID:"demo", CONTEXT:"production"}, store: createMemoryStore(), verify: async () => ({uid:"demo-user", email:"owner@example.test"}), recognize: async () => ({name:"Cliente Fictício",city:"Xinguara",phone:"99999-9999",balance:10000}), ...overrides });
test("photo parser rejects non-JPEG and preserves recognized fields without balances", () => {
  assert.equal(validatePhotoBody({image}), true);
  assert.equal(validatePhotoBody({image:"data:image/jpeg;base64,AAAA"}),false);
  assert.equal(validatePhotoBody({image:"data:image/png;base64,AAAA"}),false);
  const result = normalizePhotoResponse({name:" Nome ",totalDebt:"900"});
  assert.equal(result.name,"Nome"); assert.equal(result.city,""); assert.equal(result.totalDebt,undefined);
  assert.throws(() => normalizePhotoResponse({}));
});
test("photo endpoint requires authorization, owner and production context",async()=>{
  let calls=0; const recognize=async()=>{calls++; return {name:"Test"}};
  assert.equal((await handleClientPhoto(req({image},null),deps({recognize}))).status,401);
  assert.equal((await handleClientPhoto(req({image}),deps({recognize,verify:async()=>({uid:"other",email:"other@example.test"})}))).status,403);
  assert.equal((await handleClientPhoto(req({image}),deps({recognize,env:{CLIENT_PHOTO_ALLOWED_EMAIL:"owner@example.test",VITE_FIREBASE_PROJECT_ID:"demo",CONTEXT:"deploy-preview"}}))).status,503);
  assert.equal((await handleClientPhoto(req({image:"bad"}),deps({recognize}))).status,400);
  assert.equal(calls,0);
});
test("authorized photo returns only draft and never saves client",async()=>{
  const response=await handleClientPhoto(req({image}),deps());
  assert.equal(response.status,200); const {fields}=await response.json();
  assert.equal(fields.name,"Cliente Fictício"); assert.equal(fields.phone,"99999-9999"); assert.equal(fields.balance,undefined);
  assert.equal(response.headers.get("cache-control"),"no-store");
});
test("rate cap blocks model and provider failures do not leak details",async()=>{
  const d=deps(); for(let i=0;i<8;i++) assert.equal((await handleClientPhoto(req({image}),d)).status,200);
  assert.equal((await handleClientPhoto(req({image}),d)).status,429);
  const response=await handleClientPhoto(req({image}),deps({recognize:()=>{throw new Error("private data")}}));
  assert.equal(response.status,502); assert.ok(!(await response.text()).includes("private data"));
});

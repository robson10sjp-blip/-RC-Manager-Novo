import { test, expect, chromium, webkit } from "@playwright/test";
import { initializeTestEnvironment } from "@firebase/rules-unit-testing";
import { collection, doc, getDoc, getDocs, setDoc, updateDoc } from "firebase/firestore";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const baseURL = "http://127.0.0.1:4178";

async function login(page, email) {
  await page.goto(baseURL);
  await page.getByPlaceholder("Digite seu e-mail").fill(email);
  await page.getByPlaceholder("Digite sua senha", { exact: true }).fill("fictitious-test-password");
  await page.locator('button[type="submit"]').click();
  await expect(page).toHaveURL(/dashboard/);
  await expect.poll(() => page.evaluate(() =>
    Object.keys(localStorage).some((key) => key.startsWith("rc-manager-offline-unlock-v1:"))
  )).toBe(true);
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain("fictitious-test-password");
  await page.goto(`${baseURL}/vendas`);
  await page.getByRole("button", { name: "Nova venda", exact: true }).click();
  await expect(page.getByLabel("Cliente da venda").locator("option")).toHaveCount(2);
  const productSelect = page.locator("#new-sale-form select").nth(2);
  await expect(productSelect.locator("option")).toHaveCount(2);
}

async function createSale(page, paymentMethod, quantity, amountPaid) {
  await page.getByRole("button", { name: "Nova venda", exact: true }).click();
  await page.getByLabel("Cliente da venda").selectOption("client-test");
  await page.getByLabel("Data da compra", { exact: true }).fill("2026-09-30");
  await page.getByLabel("Vencimento", { exact: true }).fill("2026-12-30");
  await page.locator("#new-sale-form select").nth(2).selectOption("product-test");
  await page.getByLabel("Quantidade", { exact: true }).fill(String(quantity));
  await page.locator("#new-sale-form select").last().selectOption(paymentMethod);
  if (paymentMethod === "prazo") await page.getByLabel("Valor recebido agora", { exact: true }).fill(String(amountPaid));
  await page.getByRole("button", { name: "Finalizar venda", exact: true }).click();
  await expect(page.getByText("Salva no aparelho · Aguardando sincronização", { exact: true })).toBeVisible();
}

test("offline close/reopen, automatic sync to second device, cash/credit and stock conflict retry", async ({ request, browserName }, testInfo) => {
  const engine = browserName === "webkit" ? webkit : chromium;
  const email = `offline-${browserName}-${Date.now()}@rc-test.invalid`;
  const response = await request.post("http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signUp?key=fictitious", {
    data: { email, password: "fictitious-test-password", returnSecureToken: true },
  });

  expect(response.ok()).toBeTruthy();
  const { localId: uid } = await response.json();
  const environment = await initializeTestEnvironment({
    projectId: "demo-rc-manager-rules",
    firestore: { host: "127.0.0.1", port: 8080 },
  });
  const otherDeviceDb = environment.authenticatedContext(uid).firestore();
  await environment.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), "users", uid, "clients", "client-test"), {
      name: "Cliente Ficticia Offline", city: "Cidade Teste", totalDebt: 0,
    });
    await setDoc(doc(context.firestore(), "users", uid, "products", "product-test"), {
      name: "Blusa Ficticia", code: "TEST", quantity: 10, salePrice: 20, costPrice: 10,
    });
  });
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), "rc-offline-test-"));
  const contextOptions = {
    ...testInfo.project.use,
    serviceWorkers: "allow",
    ...(browserName === "chromium" ? { channel: "chromium" } : {}),
  };
  delete contextOptions.browserName;
  delete contextOptions.baseURL;
  let context;
  let other;
  try {
    context = await engine.launchPersistentContext(profile, contextOptions);
    let page = await context.newPage();
    page.on("dialog", (dialog) => dialog.dismiss());
    await login(page, email);
    const verifierKey = await page.evaluate(() =>
      Object.keys(localStorage).find((key) => key.startsWith("rc-manager-offline-unlock-v1:"))
    );
    expect(verifierKey).toBeTruthy();
    await page.evaluate((key) => localStorage.removeItem(key), verifierKey);
    await page.reload();
    await expect(page.getByRole("alert")).toContainText("Faça login com internet para habilitar o acesso offline");
    await expect(page.getByText("Cliente Ficticia Offline")).toHaveCount(0);
    await page.getByPlaceholder("Digite sua senha", { exact: true }).fill("fictitious-test-password");
    await page.locator('button[type="submit"]').click();
    await expect(page).toHaveURL(/vendas/);
    await expect.poll(() => page.evaluate(() =>
      Object.keys(localStorage).some((key) => key.startsWith("rc-manager-offline-unlock-v1:"))
    )).toBe(true);
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.reload();
    await expect.poll(
      () => page.evaluate(() => Boolean(navigator.serviceWorker.controller)),
      { timeout: 15000 },
    ).toBe(true);
    await expect(page.getByRole("button", { name: "Nova venda", exact: true })).toBeVisible();
    await context.setOffline(true);
    await createSale(page, "prazo", 2, 10);
    await expect(page.getByRole("status").filter({ hasText: "venda(s) pendente(s)" })).toContainText("1 venda(s) pendente(s)");
    await context.close();
    context = await engine.launchPersistentContext(profile, { ...contextOptions, offline: true });
    page = await context.newPage();
    page.on("dialog", (dialog) => dialog.dismiss());
    await page.goto(baseURL);
    await expect(page.getByPlaceholder("Digite sua senha", { exact: true })).toBeVisible();
    await page.goto(`${baseURL}/vendas`);
    await expect(page.getByPlaceholder("Digite sua senha", { exact: true })).toBeVisible();
    await expect(page.getByText("Cliente Ficticia Offline")).toHaveCount(0);
    await page.getByPlaceholder("Digite sua senha", { exact: true }).fill("wrong-offline-password");
    const unlockButton = page.locator('button[type="submit"]');
    await expect(unlockButton).toBeEnabled();
    await unlockButton.click();
    await expect(page.getByRole("alert")).toContainText("Senha incorreta");
    await expect(page.getByText("Cliente Ficticia Offline")).toHaveCount(0);
    await page.getByPlaceholder("Digite sua senha", { exact: true }).fill("fictitious-test-password");
    await page.locator('button[type="submit"]').click();
    await expect(page).toHaveURL(/vendas/);
    await expect(page.getByRole("status").filter({ hasText: "venda(s) pendente(s)" })).toContainText("1 venda(s) pendente(s)");
    await page.getByRole("button", { name: "Nova venda", exact: true }).click();
    await expect(page.getByLabel("Cliente da venda").locator("option")).toHaveCount(2);
    const firstProduct = page.locator("#new-sale-form select").nth(2).locator('option[value="product-test"]');
    await expect(firstProduct).toContainText("Estoque: 8");
    await createSale(page, "avista", 1, 20);
    await expect(page.getByRole("status").filter({ hasText: "venda(s) pendente(s)" })).toContainText("2 venda(s) pendente(s)");
    await context.setOffline(false);
    await expect(page.getByRole("status").filter({ hasText: "venda(s) pendente(s)" })).toContainText("0 venda(s) pendente(s)", { timeout: 45000 });
    const sales = await getDocs(collection(otherDeviceDb, "users", uid, "sales"));
    expect(sales.size).toBe(2);
    expect((await getDoc(doc(otherDeviceDb, "users", uid, "products", "product-test"))).data().quantity).toBe(7);
    for (const sale of sales.docs) {
      expect(sale.data().clientId).toBe("client-test");
      expect(sale.data().saleDate.toDate().toISOString()).toBe("2026-09-30T15:00:00.000Z");
      const payments = await getDocs(collection(otherDeviceDb, "users", uid, "sales", sale.id, "payments"));
      expect(payments.size).toBe(1);
      expect(payments.docs[0].data().value).toBe(sale.data().paymentMethod === "prazo" ? 10 : 20);
    }
    other = await context.browser().newContext(contextOptions);
    const otherPage = await other.newPage();
    await login(otherPage, email);
    await otherPage.getByRole("button", { name: "Vendas registradas", exact: true }).click();
    await expect(otherPage.getByText("Cliente Ficticia Offline", { exact: true }).first()).toBeVisible();
    await otherPage.getByRole("button", { name: "Nova venda", exact: true }).click();
    await expect(otherPage.locator("#new-sale-form select").nth(2).locator('option[value="product-test"]')).toContainText("Estoque: 7");
    await context.setOffline(true);
    await createSale(page, "prazo", 2, 5);
    await updateDoc(doc(otherDeviceDb, "users", uid, "products", "product-test"), { quantity: 1 });
    await context.setOffline(false);
    await expect(page.getByRole("alert").filter({ hasText: "Conflito de estoque" })).toBeVisible({ timeout: 45000 });
    expect((await getDocs(collection(otherDeviceDb, "users", uid, "sales"))).size).toBe(2);
    await updateDoc(doc(otherDeviceDb, "users", uid, "products", "product-test"), { quantity: 7 });
    await page.getByRole("button", { name: "Tentar novamente", exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: "venda(s) pendente(s)" })).toContainText("0 venda(s) pendente(s)", { timeout: 45000 });
    expect((await getDocs(collection(otherDeviceDb, "users", uid, "sales"))).size).toBe(3);
    expect((await getDoc(doc(otherDeviceDb, "users", uid, "products", "product-test"))).data().quantity).toBe(5);
  } finally {
    await context?.close();
    await other?.close();
    await environment.cleanup();
    await fs.rm(profile, { recursive: true, force: true });
  }
});

test("Rio Maria client creation, legacy edit, sale and city filter keep one canonical city", async ({ request, browserName }) => {
  const engine = browserName === "webkit" ? webkit : chromium;
  const email = `rio-maria-${browserName}-${Date.now()}@rc-test.invalid`;
  const response = await request.post("http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signUp?key=fictitious", {
    data: { email, password: "fictitious-test-password", returnSecureToken: true },
  });
  expect(response.ok()).toBeTruthy();
  const { localId: uid } = await response.json();
  const environment = await initializeTestEnvironment({
    projectId: "demo-rc-manager-rules",
    firestore: { host: "127.0.0.1", port: 8080 },
  });
  const serverDb = environment.authenticatedContext(uid).firestore();
  const legacyClientId = "rio-maria-legacy-client";
  await environment.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), "users", uid, "clients", legacyClientId), {
      name: "Cliente Legada Rio", city: "  RIO   MARIA – PA ", totalDebt: 0,
    });
    await setDoc(doc(context.firestore(), "users", uid, "products", "rio-product"), {
      name: "Blusa Teste Rio", code: "RIO-1", quantity: 10, salePrice: 20, costPrice: 10,
    });
  });
  const browser = await engine.launch();
  const context = await browser.newContext({ serviceWorkers: "allow" });
  const page = await context.newPage();
  try {
    await login(page, email);
    await page.goto(`${baseURL}/clientes`);
    await page.getByLabel("Pesquisar clientes").fill("Cliente Legada Rio");
    const legacyRow = page.locator(".cl-row").filter({ hasText: "Cliente Legada Rio" });
    await expect(legacyRow).toContainText("Rio Maria – PA");
    await legacyRow.getByRole("button", { name: "Editar" }).click();
    const cityField = page.locator('form select[name="city"]');
    await expect(cityField).toHaveValue("Rio Maria – PA");
    await cityField.selectOption({ label: "Rio Maria – PA" });
    const editDialog = page.waitForEvent("dialog");
    await page.getByRole("button", { name: "Salvar alterações", exact: true }).click();
    await (await editDialog).accept();
    await expect.poll(async () =>
      (await getDoc(doc(serverDb, "users", uid, "clients", legacyClientId))).data().city
    ).toBe("Rio Maria – PA");
    expect((await getDoc(doc(serverDb, "users", uid, "clients", legacyClientId))).id).toBe(legacyClientId);

    await page.getByRole("button", { name: "Novo cliente" }).click();
    await page.getByLabel("Nome completo", { exact: true }).fill("Cliente Nova Rio");
    await page.locator('form select[name="city"]').selectOption({ label: "Rio Maria – PA" });
    const createDialog = page.waitForEvent("dialog");
    await page.getByRole("button", { name: "Cadastrar cliente", exact: true }).click();
    await (await createDialog).accept();
    await expect.poll(async () => {
      const clients = await getDocs(collection(serverDb, "users", uid, "clients"));
      return clients.docs.find((record) => record.data().name === "Cliente Nova Rio")?.data().city;
    }).toBe("Rio Maria – PA");
    const clients = await getDocs(collection(serverDb, "users", uid, "clients"));
    const createdClient = clients.docs.find((record) => record.data().name === "Cliente Nova Rio");
    expect(createdClient.data().city).toBe("Rio Maria – PA");

    await page.goto(`${baseURL}/vendas`);
    await page.getByRole("button", { name: "Nova venda", exact: true }).click();
    await page.getByLabel("Cliente da venda").selectOption(createdClient.id);
    await page.locator("#new-sale-form select").nth(2).selectOption("rio-product");
    await page.getByLabel("Quantidade", { exact: true }).fill("1");
    await page.locator("#new-sale-form select").last().selectOption("prazo");
    await page.getByLabel("Valor recebido agora", { exact: true }).fill("5");
    await page.getByRole("button", { name: "Finalizar venda", exact: true }).click();
    await expect(page.getByText("Salva no aparelho · Aguardando sincronização", { exact: true })).toBeVisible();
    await expect(page.getByRole("status").filter({ hasText: "venda(s) pendente(s)" })).toContainText("0 venda(s) pendente(s)", { timeout: 30000 });
    const sales = await getDocs(collection(serverDb, "users", uid, "sales"));
    expect(sales.size).toBe(1);
    const savedSale = sales.docs[0].data();
    expect(savedSale.clientId).toBe(createdClient.id);
    expect(savedSale.tripCity).toBe("Rio Maria – PA");
    expect(savedSale.pendingAmount).toBe(15);
    expect((await getDoc(doc(serverDb, "users", uid, "products", "rio-product"))).data().quantity).toBe(9);
    const payments = await getDocs(collection(serverDb, "users", uid, "sales", sales.docs[0].id, "payments"));
    expect(payments.size).toBe(1);
    expect(payments.docs[0].data().value).toBe(5);

    const cityFilter = page.locator(".sl-filters select").nth(2);
    const cityOptionCount = await cityFilter.locator("option").count();
    expect(cityOptionCount).toBe(2);
    await cityFilter.selectOption({ index: 1 });
    await expect(page.getByText("Cliente Nova Rio", { exact: true }).first()).toBeVisible();
  } finally {
    await context.close();
    await browser.close();
    await environment.cleanup();
  }
});

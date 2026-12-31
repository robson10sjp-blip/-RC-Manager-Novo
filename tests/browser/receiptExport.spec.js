import { test, expect } from "@playwright/test";
import fs from "node:fs/promises";

const baseURL = "http://127.0.0.1:4178";

async function openReceipt(page, query = "?image-only") {
  await page.goto(`${baseURL}/tests/receipt-export.html${query}`);
  await page.getByRole("button", { name: "Abrir recibo" }).click();
  return page.getByRole("dialog", { name: "Visualizar recibo" });
}

async function waitForReady(dialog) {
  const button = dialog.getByRole("button", { name: "Enviar recibo" });
  await expect(button).toBeEnabled({ timeout: 60000 });
  return button;
}

async function readDownload(download) {
  const path = await download.path();
  expect(path).toBeTruthy();
  return fs.readFile(path);
}

async function readSharedPng(page) {
  const file = await page.evaluate(async () => {
    const shared = window.__receiptExportProbe.sharedFile;
    const dataUrl = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = reject;
      reader.readAsDataURL(shared);
    });
    return {
      name: shared.name,
      type: shared.type,
      base64: dataUrl.split(",")[1],
    };
  });
  return { ...file, png: Buffer.from(file.base64, "base64") };
}

async function openPngImage(page, png, alt, screenshotPath) {
  const imagePage = await page.context().newPage();
  await imagePage.setViewportSize({ width: 720, height: 1400 });
  await imagePage.setContent(
    `<img alt="${alt}" style="display:block;width:600px;height:auto;margin:auto" src="data:image/png;base64,${png.toString("base64")}">`
  );
  const image = imagePage.getByRole("img", { name: alt });
  await expect(image).toBeVisible();
  await image.evaluate((element) => element.decode());
  const openedImage = await image.evaluate((element) => {
    const canvas = document.createElement("canvas");
    canvas.width = element.naturalWidth;
    canvas.height = element.naturalHeight;
    const context = canvas.getContext("2d");
    context.drawImage(element, 0, 0);
    const sampleHeight = Math.max(1, Math.floor(element.naturalHeight / 5));
    const sections = Array.from({ length: 5 }, (_, index) => {
      const { data } = context.getImageData(
        0,
        index * sampleHeight,
        element.naturalWidth,
        sampleHeight
      );
      let nonWhitePixels = 0;
      for (let offset = 0; offset < data.length; offset += 4) {
        if (data[offset] < 235 || data[offset + 1] < 235 || data[offset + 2] < 235) {
          nonWhitePixels += 1;
        }
      }
      return nonWhitePixels;
    });
    return {
      width: element.naturalWidth,
      height: element.naturalHeight,
      sections,
    };
  });
  await imagePage.setViewportSize({
    width: 720,
    height: Math.ceil(openedImage.height * 600 / openedImage.width) + 24,
  });
  await imagePage.screenshot({ path: screenshotPath, fullPage: true });
  await imagePage.close();
  return openedImage;
}

function expectPngFile(bytes, portrait = true) {
  expect(bytes.subarray(0, 8)).toEqual(
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
  );
  const width = bytes.readUInt32BE(16);
  const height = bytes.readUInt32BE(20);
  expect(width).toBeGreaterThan(500);
  if (portrait) expect(height).toBeGreaterThan(width);
  expect(width).toBeLessThanOrEqual(12_000);
  expect(height).toBeLessThanOrEqual(12_000);
  return { width, height };
}

async function instrumentReceiptExports(
  page,
  {
    enableShare = false,
    failShare = false,
    failEncodings = 0,
    slowGenerationMs = 0,
  } = {}
) {
  await page.addInitScript((options) => {
    const probe = {
      drawnText: [],
      pngEncodes: 0,
      forcedEncodingFailures: 0,
      canvases: [],
      toDataURLCalls: 0,
      shareCalls: 0,
      sharedFiles: [],
      sharedFile: null,
      shareGestureActive: [],
      downloadedFile: null,
      objectUrls: new Set(),
      blobStarted: false,
    };
    window.__receiptExportProbe = probe;

    Object.defineProperty(navigator, "canShare", {
      configurable: true,
      value: ({ files } = {}) => Boolean(
        options.enableShare &&
          files?.length === 1 &&
          files[0]?.type === "image/png"
      ),
    });
    if (options.enableShare) {
      Object.defineProperty(navigator, "share", {
        configurable: true,
        value: async ({ files }) => {
          const file = files[0];
          probe.shareCalls += 1;
          probe.sharedFiles.push(file);
          probe.sharedFile = file;
          probe.shareGestureActive.push(navigator.userActivation?.isActive ?? null);
          if (options.failShare) {
            const error = new Error("File sharing is not allowed.");
            error.name = "NotAllowedError";
            throw error;
          }
        },
      });
    }

    const originalFillText = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (text, ...args) {
      probe.drawnText.push(String(text));
      return originalFillText.call(this, text, ...args);
    };

    const originalToBlob = HTMLCanvasElement.prototype.toBlob;
    let remainingFailures = options.failEncodings;
    let delayFirstPng = options.slowGenerationMs > 0;
    HTMLCanvasElement.prototype.toBlob = function (callback, type, quality) {
      if (type !== "image/png") {
        return originalToBlob.call(this, callback, type, quality);
      }

      probe.pngEncodes += 1;
      probe.canvases.push({ element: this, width: this.width, height: this.height });
      if (remainingFailures > 0) {
        remainingFailures -= 1;
        probe.forcedEncodingFailures += 1;
        callback(null);
        return;
      }
      if (delayFirstPng) {
        delayFirstPng = false;
        probe.blobStarted = true;
        setTimeout(
          () => originalToBlob.call(this, callback, type, quality),
          options.slowGenerationMs
        );
        return;
      }
      return originalToBlob.call(this, callback, type, quality);
    };

    const originalToDataURL = HTMLCanvasElement.prototype.toDataURL;
    HTMLCanvasElement.prototype.toDataURL = function (...args) {
      probe.toDataURLCalls += 1;
      return originalToDataURL.apply(this, args);
    };

    const originalCreateObjectURL = URL.createObjectURL.bind(URL);
    const originalRevokeObjectURL = URL.revokeObjectURL.bind(URL);
    URL.createObjectURL = (blob) => {
      probe.downloadedFile = blob;
      const url = originalCreateObjectURL(blob);
      probe.objectUrls.add(url);
      return url;
    };
    URL.revokeObjectURL = (url) => {
      probe.objectUrls.delete(url);
      return originalRevokeObjectURL(url);
    };
  }, { enableShare, failShare, failEncodings, slowGenerationMs });
}

async function expectReleasedCanvasResources(page) {
  await expect.poll(() => page.evaluate(() => ({
    canvasesReleased: window.__receiptExportProbe.canvases.every(
      ({ element }) => element.width === 0 && element.height === 0
    ),
    temporaryUrls: window.__receiptExportProbe.objectUrls.size,
  }))).toEqual({
    canvasesReleased: true,
    temporaryUrls: 0,
  });
}

test("recibo familiar gera e compartilha PNG completo com subtotais e assinatura", async ({
  page,
}) => {
  await instrumentReceiptExports(page, { enableShare: true });
  const dialog = await openReceipt(page);
  await expect(dialog.getByText("Subtotal · Pessoa A", { exact: true })).toBeVisible();
  await expect(dialog.getByText("Subtotal · Pessoa B", { exact: true })).toBeVisible();
  await expect(dialog.getByText(/R\$\s*470,00/).first()).toBeVisible();
  await expect(dialog.getByText(/R\$\s*490,00/).first()).toBeVisible();
  await expect(dialog.getByText(/R\$\s*960,00/).first()).toBeVisible();

  const sendButton = await waitForReady(dialog);
  const prepared = await page.evaluate(() => ({
    pngEncodes: window.__receiptExportProbe.pngEncodes,
    drawnText: window.__receiptExportProbe.drawnText,
    toDataURLCalls: window.__receiptExportProbe.toDataURLCalls,
  }));
  const drawnText = prepared.drawnText.join("");
  expect(prepared.pngEncodes).toBe(1);
  expect(drawnText).toContain("Subtotal · Pessoa A");
  expect(drawnText).toContain("Subtotal · Pessoa B");
  expect(drawnText).toContain("470,00");
  expect(drawnText).toContain("490,00");
  expect(drawnText).toContain("960,00");
  expect(drawnText).toContain("Robson Henrique");
  expect(drawnText).toContain("Robson Henrique Pereira Fernandes · RC Confecções");
  expect(prepared.toDataURLCalls).toBe(0);
  await expect(page.locator("iframe.html2canvas-container")).toHaveCount(0);

  await sendButton.click();
  await expect.poll(() =>
    page.evaluate(() => window.__receiptExportProbe.shareCalls)
  ).toBe(1);
  expect(await page.evaluate(() =>
    window.__receiptExportProbe.shareGestureActive[0]
  )).not.toBe(false);
  expect(await page.evaluate(() => window.__receiptExportProbe.pngEncodes)).toBe(1);

  const { png, name, type } = await readSharedPng(page);
  expect(name).toMatch(/\.png$/);
  expect(type).toBe("image/png");
  const dimensions = expectPngFile(png);
  const openedImage = await openPngImage(
    page,
    png,
    "Recibo familiar completo",
    "test-results/receipt-family-open.png"
  );
  expect(openedImage.width).toBe(dimensions.width);
  expect(openedImage.height).toBe(dimensions.height);
  expect(openedImage.sections.every((section) => section > 0)).toBe(true);
});

test("recibo simples usa os dados da prévia e inclui total e assinatura", async ({
  page,
}) => {
  await instrumentReceiptExports(page, { enableShare: true });
  const dialog = await openReceipt(page, "?image-only&simple");
  await expect(dialog.getByText("Blusa de teste", { exact: true })).toBeVisible();
  await expect(dialog.getByText(/R\$\s*960,00/).first()).toBeVisible();

  const sendButton = await waitForReady(dialog);
  const preparedText = await page.evaluate(
    () => window.__receiptExportProbe.drawnText
  );
  const drawnText = preparedText.join("");
  expect(drawnText).toContain("Blusa de teste");
  expect(drawnText).toContain("960,00");
  expect(drawnText).toContain("Robson Henrique");

  await sendButton.click();
  await expect.poll(() =>
    page.evaluate(() => window.__receiptExportProbe.shareCalls)
  ).toBe(1);
  const { png, type } = await readSharedPng(page);
  expect(type).toBe("image/png");
  const dimensions = expectPngFile(png, false);
  const openedImage = await openPngImage(
    page,
    png,
    "Recibo simples",
    "test-results/receipt-simple-open.png"
  );
  expect(openedImage.width).toBe(dimensions.width);
  expect(openedImage.height).toBe(dimensions.height);
  expect(openedImage.sections.every((section) => section > 0)).toBe(true);
});

test("trocar rapidamente de venda descarta a imagem anterior", async ({ page }) => {
  await instrumentReceiptExports(page, { enableShare: true });
  const firstDialog = await openReceipt(page);
  await waitForReady(firstDialog);
  await firstDialog.getByRole("button", { name: "Enviar recibo" }).click();
  await expect.poll(() =>
    page.evaluate(() => window.__receiptExportProbe.shareCalls)
  ).toBe(1);
  const oldTextCount = await page.evaluate(
    () => window.__receiptExportProbe.drawnText.length
  );

  await page.getByRole("button", { name: "Trocar venda" })
    .evaluate((button) => button.click());
  const nextDialog = page.getByRole("dialog", { name: "Visualizar recibo" });
  await expect(nextDialog.getByText("Blusa de teste", { exact: true })).toBeVisible();
  const nextSendButton = await waitForReady(nextDialog);
  const nextText = await page.evaluate(
    (start) => window.__receiptExportProbe.drawnText.slice(start),
    oldTextCount
  );
  expect(nextText.join("")).toContain("Blusa de teste");
  expect(nextText.join("")).not.toContain("Produto do grupo A");

  await nextSendButton.click();
  await expect.poll(() =>
    page.evaluate(() => window.__receiptExportProbe.shareCalls)
  ).toBe(2);
  const sharedState = await page.evaluate(() => ({
    distinctFiles: window.__receiptExportProbe.sharedFiles[0]
      !== window.__receiptExportProbe.sharedFiles[1],
    fileName: window.__receiptExportProbe.sharedFile.name,
  }));
  expect(sharedState.distinctFiles).toBe(true);
  expect(sharedState.fileName).toContain("IMPLE2");
  const { png } = await readSharedPng(page);
  expectPngFile(png, false);
});

test("geração lenta ocorre antes do toque e compartilhar usa o gesto ativo", async ({
  page,
}) => {
  await instrumentReceiptExports(page, {
    enableShare: true,
    slowGenerationMs: 1200,
  });
  const dialog = await openReceipt(page, "?image-only&simple");
  const preparing = dialog.getByRole("button", { name: "Preparando recibo…" });
  await expect(preparing).toBeDisabled();
  await expect(dialog.getByRole("button", { name: "Fechar recibo" })).toBeEnabled();
  await page.waitForFunction(
    () => window.__receiptExportProbe.blobStarted
  );
  await expect.poll(() =>
    page.evaluate(() => window.__receiptExportProbe.shareCalls)
  ).toBe(0);

  const sendButton = await waitForReady(dialog);
  await sendButton.click();
  await expect.poll(() =>
    page.evaluate(() => window.__receiptExportProbe.shareCalls)
  ).toBe(1);
  expect(await page.evaluate(() =>
    window.__receiptExportProbe.shareGestureActive[0]
  )).not.toBe(false);
  expect(await page.evaluate(() => window.__receiptExportProbe.pngEncodes)).toBe(1);
});

test("fechar durante a geração aborta o trabalho e libera o canvas", async ({
  page,
}) => {
  await instrumentReceiptExports(page, { slowGenerationMs: 1200 });
  const dialog = await openReceipt(page, "?image-only");
  await page.waitForFunction(() => window.__receiptExportProbe.blobStarted);
  await dialog.getByRole("button", { name: "Fechar recibo" }).click();
  await expect(page.getByRole("dialog", { name: "Visualizar recibo" })).toHaveCount(0);
  await expectReleasedCanvasResources(page);

  await page.getByRole("button", { name: "Abrir recibo" }).click();
  const reopened = page.getByRole("dialog", { name: "Visualizar recibo" });
  await expect(reopened.getByRole("button", { name: "Enviar recibo" })).toBeEnabled({
    timeout: 60000,
  });
  expect(await page.evaluate(() => window.__receiptExportProbe.pngEncodes)).toBe(2);
  await reopened.getByRole("button", { name: "Fechar recibo" }).click();
  await expectReleasedCanvasResources(page);
});

test("erro de codificação mostra etapa e nome e permite tentar de novo", async ({
  page,
}) => {
  await instrumentReceiptExports(page, { failEncodings: 1 });
  const dialog = await openReceipt(page, "?image-only");
  await expect.poll(() =>
    page.evaluate(() => window.__receiptExportProbe.forcedEncodingFailures)
  ).toBe(1);
  const retry = dialog.getByRole("button", { name: "Tentar novamente" });
  await expect(retry).toBeEnabled({ timeout: 60000 });
  await expect(dialog.getByRole("status")).toContainText(
    "Codificando PNG (ReceiptImageEncodingError)"
  );

  await retry.click();
  const sendButton = await waitForReady(dialog);
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    sendButton.click(),
  ]);
  expectPngFile(await readDownload(download));
});

test("se o navegador não compartilhar o arquivo, salva o mesmo PNG", async ({
  page,
}) => {
  await instrumentReceiptExports(page);
  const dialog = await openReceipt(page, "?image-only&simple");
  const sendButton = await waitForReady(dialog);
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    sendButton.click(),
  ]);
  const downloadedPng = await readDownload(download);
  expectPngFile(downloadedPng, false);
  await expect(dialog.getByRole("status")).toContainText("PNG foi salvo");
  expect(await page.evaluate(() =>
    window.__receiptExportProbe.pngEncodes
  )).toBe(1);
});

test("se o compartilhamento falhar, salva exatamente o arquivo compartilhado", async ({
  page,
}) => {
  await instrumentReceiptExports(page, { enableShare: true, failShare: true });
  const dialog = await openReceipt(page, "?image-only&simple");
  const sendButton = await waitForReady(dialog);
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    sendButton.click(),
  ]);
  const downloadedPng = await readDownload(download);
  const sharedPng = await readSharedPng(page);
  expect(downloadedPng).toEqual(sharedPng.png);
  expect(await page.evaluate(() =>
    window.__receiptExportProbe.downloadedFile
      === window.__receiptExportProbe.sharedFile
  )).toBe(true);
  expectPngFile(downloadedPng, false);
});

test("preparações repetidas liberam os canvases e não regeneram ao enviar", async ({
  page,
}) => {
  await instrumentReceiptExports(page);
  await page.goto(`${baseURL}/tests/receipt-export.html?stress`);

  for (let cycle = 1; cycle <= 3; cycle += 1) {
    await page.getByRole("button", { name: "Abrir recibo" }).click();
    const dialog = page.getByRole("dialog", { name: "Visualizar recibo" });
    const sendButton = await waitForReady(dialog);
    expect(await page.evaluate(() =>
      window.__receiptExportProbe.pngEncodes
    )).toBe(cycle);

    const [download] = await Promise.all([
      page.waitForEvent("download"),
      sendButton.click(),
    ]);
    expectPngFile(await readDownload(download));
    expect(await page.evaluate(() =>
      window.__receiptExportProbe.pngEncodes
    )).toBe(cycle);

    await dialog.getByRole("button", { name: "Fechar recibo" }).click();
    await expectReleasedCanvasResources(page);
  }
});

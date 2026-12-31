import html2canvas from "html2canvas";
import jsPDF from "jspdf";

const A5_WIDTH_MM = 148;
const A5_HEIGHT_MM = 210;
const RENDER_TIMEOUT_MS = 20000;
const FONT_READY_TIMEOUT_MS = 2500;
const MAX_CANVAS_PIXELS = 6_000_000;
const MAX_CANVAS_DIMENSION = 12_000;
const MIN_CAPTURE_SCALE = 0.5;

function createAbortError() {
  return new DOMException("A geração do recibo foi cancelada.", "AbortError");
}

function throwIfAborted(signal) {
  if (signal?.aborted) throw createAbortError();
}

function waitForPromise(promise, signal) {
  if (!signal) return promise;
  throwIfAborted(signal);

  return new Promise((resolve, reject) => {
    const abortHandler = () => {
      signal.removeEventListener("abort", abortHandler);
      reject(createAbortError());
    };
    signal.addEventListener("abort", abortHandler, { once: true });

    Promise.resolve(promise).then(
      (value) => {
        signal.removeEventListener("abort", abortHandler);
        resolve(value);
      },
      (error) => {
        signal.removeEventListener("abort", abortHandler);
        reject(error);
      }
    );
  });
}

function releaseCanvas(canvas) {
  if (!canvas) return;
  canvas.width = 0;
  canvas.height = 0;
}

function removeNewHtml2CanvasFrames(existingFrames) {
  document.querySelectorAll("iframe.html2canvas-container").forEach((frame) => {
    if (existingFrames.has(frame)) return;
    frame.contentWindow?.stop?.();
    frame.remove();
  });
}

function getCaptureDimensions(element) {
  const pages = element.matches?.("[data-rcp-page]")
    ? [element]
    : Array.from(element.querySelectorAll("[data-rcp-page]"));

  if (pages.length === 0) {
    throw new Error("Não foi possível localizar as páginas do recibo.");
  }

  const dimensions = pages.map((page) => {
    const zoom = Number.parseFloat(getComputedStyle(page).zoom) || 1;
    const bounds = page.getBoundingClientRect();
    return {
      width: bounds.width / zoom,
      height: bounds.height / zoom,
    };
  });

  return {
    width: Math.ceil(Math.max(...dimensions.map(({ width }) => width))),
    height: Math.ceil(dimensions.reduce((total, { height }) => total + height, 0)),
  };
}

function getCaptureScale({ width, height }, maxPixels = MAX_CANVAS_PIXELS) {
  const scale = Math.min(
    2,
    Math.sqrt(maxPixels / (width * height)),
    MAX_CANVAS_DIMENSION / width,
    MAX_CANVAS_DIMENSION / height
  );

  if (!Number.isFinite(scale) || scale < MIN_CAPTURE_SCALE) {
    throw new Error(
      "Este recibo excede o tamanho seguro para captura. Reduza os itens e tente novamente."
    );
  }

  return scale;
}

async function waitForReceiptFonts(signal) {
  if (!document.fonts?.ready) return;

  throwIfAborted(signal);
  let timer;
  let abortHandler;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(resolve, FONT_READY_TIMEOUT_MS);
  });
  const aborted = signal
    ? new Promise((_, reject) => {
        abortHandler = () => reject(createAbortError());
        signal.addEventListener("abort", abortHandler, { once: true });
      })
    : new Promise(() => {});

  const result = await Promise.race([
    Promise.resolve(document.fonts.ready),
    timeout,
    aborted,
  ]).finally(() => {
    clearTimeout(timer);
    if (abortHandler) signal.removeEventListener("abort", abortHandler);
  });

  if (result === undefined && timer !== undefined && !signal?.aborted) {
    console.warn("Fontes do recibo demoraram; a exportação continuará com as fontes disponíveis.");
  }
}

async function captureElement(element, {
  signal,
  onclone,
  timeoutMessage,
  maxPixels = MAX_CANVAS_PIXELS,
}) {
  throwIfAborted(signal);
  const dimensions = getCaptureDimensions(element);
  const existingFrames = new Set(
    document.querySelectorAll("iframe.html2canvas-container")
  );
  let timedOut = false;
  let timer;
  let abortHandler;

  const capture = html2canvas(element, {
      scale: getCaptureScale(dimensions, maxPixels),
      width: dimensions.width,
      height: dimensions.height,
      useCORS: true,
      backgroundColor: "#ffffff",
      logging: false,
      scrollX: 0,
      scrollY: 0,
      windowWidth: 1280,
      imageTimeout: 10000,
      onclone: (clonedDocument, clonedElement) => {
        throwIfAborted(signal);
        onclone?.(clonedDocument, clonedElement);
      },
    }).then((canvas) => {
      if (signal?.aborted || timedOut) {
        releaseCanvas(canvas);
        throw createAbortError();
      }
      return canvas;
    });

  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      timedOut = true;
      removeNewHtml2CanvasFrames(existingFrames);
      reject(new Error(timeoutMessage));
    }, RENDER_TIMEOUT_MS);
  });
  const aborted = signal
    ? new Promise((_, reject) => {
        abortHandler = () => {
          removeNewHtml2CanvasFrames(existingFrames);
          reject(createAbortError());
        };
        signal.addEventListener("abort", abortHandler, { once: true });
        if (signal.aborted) abortHandler();
      })
    : new Promise(() => {});

  try {
    return await Promise.race([capture, timeout, aborted]);
  } finally {
    clearTimeout(timer);
    if (abortHandler) signal.removeEventListener("abort", abortHandler);
    removeNewHtml2CanvasFrames(existingFrames);
  }
}

function addPdfPage(pdf, canvas) {
  const imageData = canvas.toDataURL("image/jpeg", 0.92);
  pdf.addImage(
    imageData,
    "JPEG",
    0,
    0,
    A5_WIDTH_MM,
    A5_HEIGHT_MM,
    undefined,
    "FAST"
  );
}

// Cada página do modelo A5 vira uma página do PDF, com o mesmo layout da impressão.
async function renderReceiptPdf(element, signal) {
  await waitForReceiptFonts(signal);
  throwIfAborted(signal);

  const pages = Array.from(element.querySelectorAll("[data-rcp-page]"));

  if (pages.length === 0) {
    throw new Error("Não foi possível localizar as páginas do recibo.");
  }

  const pdf = new jsPDF({
    orientation: "portrait",
    unit: "mm",
    format: "a5",
    compress: true,
  });

  for (let index = 0; index < pages.length; index += 1) {
    throwIfAborted(signal);
    let canvas;
    try {
      canvas = await captureElement(pages[index], {
        signal,
        timeoutMessage: "Tempo esgotado ao gerar o PDF do recibo.",
        onclone: (clonedDocument, clonedPage) => {
          clonedDocument.body.style.margin = "0";
          clonedDocument.body.appendChild(clonedPage);
          Object.assign(clonedPage.style, {
            position: "absolute",
            top: "0",
            left: "0",
            margin: "0",
            zoom: "1",
            visibility: "visible",
            boxShadow: "none",
            border: "0",
            borderRadius: "0",
          });
        },
      });

      if (
        !canvas.width ||
        !canvas.height ||
        canvas.width * canvas.height > MAX_CANVAS_PIXELS
      ) {
        throw new Error("Não foi possível desenhar o recibo em resolução segura.");
      }

      if (index > 0) pdf.addPage("a5", "portrait");
      addPdfPage(pdf, canvas);
    } finally {
      releaseCanvas(canvas);
    }
  }

  throwIfAborted(signal);
  return pdf;
}

// Imprime em um iframe isolado, para a impressão ter o mesmo layout A5 do PDF
// sem páginas em branco da tela do sistema.
export async function printReceipt(element, signal, cleanupRegistry) {
  if (!element) throw new Error("Recibo não encontrado.");
  throwIfAborted(signal);

  if (document.fonts?.ready) {
    await waitForPromise(document.fonts.ready, signal);
  }
  throwIfAborted(signal);

  const iframe = document.createElement("iframe");
  iframe.setAttribute("aria-hidden", "true");
  Object.assign(iframe.style, {
    position: "fixed",
    right: "0",
    bottom: "0",
    width: "0",
    height: "0",
    border: "0",
  });
  document.body.appendChild(iframe);

  try {
    const frameDocument = iframe.contentDocument;
    frameDocument.open();
    frameDocument.write(
      "<!doctype html><html><head><meta charset=\"utf-8\"><title>Recibo RC Confecções</title></head><body></body></html>"
    );
    frameDocument.close();

    document
      .querySelectorAll('style, link[rel="stylesheet"]')
      .forEach((node) => frameDocument.head.appendChild(node.cloneNode(true)));
    frameDocument.body.innerHTML = element.outerHTML;

    await waitForPromise(new Promise((resolve) => setTimeout(resolve, 600)), signal);
    if (frameDocument.fonts?.ready) {
      await waitForPromise(frameDocument.fonts.ready, signal);
    }

    iframe.contentWindow.focus();
    iframe.contentWindow.print();
    let timer;
    let removed = false;
    const cleanup = () => {
      if (removed) return;
      removed = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", cleanup);
      iframe.remove();
      cleanupRegistry?.delete(cleanup);
    };
    cleanupRegistry?.add(cleanup);
    signal?.addEventListener("abort", cleanup, { once: true });
    timer = setTimeout(cleanup, 60000);
  } catch (error) {
    iframe.remove();
    throw error;
  }
}

export async function generateReceiptPdf(
  element,
  receiptNumber = "000001",
  signal
) {
  if (!element) {
    alert("Não foi possível localizar o recibo.");
    return;
  }

  const pdf = await renderReceiptPdf(element, signal);

  pdf.save(
    `Recibo-RC-${String(receiptNumber).padStart(6, "0")}.pdf`
  );
}

export function getShareReceiptFileName(receiptNumber) {
  const number = String(receiptNumber ?? "").replace(/\D/g, "");
  return number
    ? `Recibo-RC-Confeccoes-${number.padStart(6, "0")}.pdf`
    : "Recibo-RC-Confeccoes.pdf";
}

export async function buildReceiptPdfFile(element, receiptNumber, signal) {
  if (!element) {
    throw new Error("Recibo não encontrado.");
  }

  const pdf = await renderReceiptPdf(element, signal);
  return new File([pdf.output("blob")], getShareReceiptFileName(receiptNumber), {
    type: "application/pdf",
  });
}

export function canShareReceiptFile(file) {
  return (
    typeof navigator !== "undefined" &&
    typeof navigator.share === "function" &&
    typeof navigator.canShare === "function" &&
    navigator.canShare({ files: [file] })
  );
}

export function downloadReceiptFile(file, cleanupRegistry) {
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  let timer;
  let revoked = false;
  const revoke = () => {
    if (revoked) return;
    revoked = true;
    clearTimeout(timer);
    URL.revokeObjectURL(url);
    cleanupRegistry?.delete(revoke);
  };

  cleanupRegistry?.add(revoke);
  link.href = url;
  link.download = file.name;
  try {
    document.body.appendChild(link);
    link.click();
  } finally {
    link.remove();
    timer = setTimeout(revoke, 10000);
  }
  return revoke;
}

import { buildReceiptModel, formatReceiptCurrency } from "./receiptModel.js";

const CANVAS_WIDTH = 1120;
const CANVAS_MARGIN = 36;
const CONTENT_WIDTH = CANVAS_WIDTH - CANVAS_MARGIN * 2;
const MAX_IMAGE_PIXELS = 8_000_000;
const MAX_IMAGE_DIMENSION = 12_000;
const PNG_ENCODING_TIMEOUT_MS = 15_000;
const IMAGE_ENCODING_ERROR_NAME = "ReceiptImageEncodingError";

const COLORS = {
  navy: "#0b1b33",
  gold: "#c9a227",
  text: "#0b1b33",
  muted: "#6b7280",
  light: "#f3f4f6",
  border: "#e5e7eb",
  white: "#ffffff",
};

function createAbortError() {
  return new DOMException("A geração do recibo foi cancelada.", "AbortError");
}

function throwIfAborted(signal) {
  if (signal?.aborted) throw createAbortError();
}

function withImageStage(error, stage) {
  const stagedError = new Error(
    error instanceof Error ? error.message : String(error)
  );
  stagedError.name = typeof error?.name === "string" ? error.name : "Error";
  stagedError.stage = stage;
  stagedError.cause = error;
  return stagedError;
}

function waitForAbortable(promise, signal) {
  if (!signal) return promise;
  throwIfAborted(signal);

  return new Promise((resolve, reject) => {
    const abortHandler = () => reject(createAbortError());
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

async function loadReceiptFonts(signal) {
  if (!document.fonts?.load) return;

  await waitForAbortable(
    Promise.all([
      document.fonts.load('400 24px "Poppins"'),
      document.fonts.load('700 24px "Poppins"'),
      document.fonts.load('400 64px "Great Vibes"'),
    ]),
    signal
  );
  throwIfAborted(signal);
}

function setFont(context, size, weight = 400, family = "Poppins") {
  context.font = `${weight} ${size}px "${family}"`;
}

function splitLongWord(context, word, maxWidth) {
  const pieces = [];
  let piece = "";
  for (const character of word) {
    const next = piece + character;
    if (piece && context.measureText(next).width > maxWidth) {
      pieces.push(piece);
      piece = character;
    } else {
      piece = next;
    }
  }
  if (piece) pieces.push(piece);
  return pieces;
}

function wrapText(context, value, maxWidth) {
  const words = String(value ?? "").trim().split(/\s+/).filter(Boolean);
  if (!words.length) return [""];

  const lines = [];
  let line = "";
  for (const originalWord of words) {
    const wordPieces = context.measureText(originalWord).width > maxWidth
      ? splitLongWord(context, originalWord, maxWidth)
      : [originalWord];
    for (const word of wordPieces) {
      const next = line ? `${line} ${word}` : word;
      if (line && context.measureText(next).width > maxWidth) {
        lines.push(line);
        line = word;
      } else {
        line = next;
      }
    }
  }
  if (line) lines.push(line);
  return lines;
}

function drawTrackedText(context, value, x, y, spacing = 1.4) {
  let cursorX = x;
  for (const character of String(value)) {
    context.fillText(character, cursorX, y);
    cursorX += context.measureText(character).width + spacing;
  }
  return cursorX - x;
}

function measureTrackedText(context, value, spacing) {
  return [...String(value)].reduce(
    (width, character) => width + context.measureText(character).width + spacing,
    0
  ) - spacing;
}

function drawLabel(context, value, x, y, options = {}) {
  const {
    align = "left",
    color = COLORS.muted,
    size = 14,
    spacing = 1.6,
  } = options;
  const text = String(value).toLocaleUpperCase("pt-BR");
  setFont(context, size, 700);
  context.fillStyle = color;
  context.textAlign = "left";
  const width = measureTrackedText(context, text, spacing);
  const startX = align === "right" ? x - width : align === "center" ? x - width / 2 : x;
  drawTrackedText(context, text, startX, y, spacing);
}

function roundedRect(context, x, y, width, height, radius) {
  const boundedRadius = Math.min(radius, width / 2, height / 2);
  context.beginPath();
  context.moveTo(x + boundedRadius, y);
  context.arcTo(x + width, y, x + width, y + height, boundedRadius);
  context.arcTo(x + width, y + height, x, y + height, boundedRadius);
  context.arcTo(x, y + height, x, y, boundedRadius);
  context.arcTo(x, y, x + width, y, boundedRadius);
  context.closePath();
}

function fillRoundedRect(context, x, y, width, height, radius, fill, stroke) {
  roundedRect(context, x, y, width, height, radius);
  context.fillStyle = fill;
  context.fill();
  if (stroke) {
    context.strokeStyle = stroke;
    context.lineWidth = 2;
    context.stroke();
  }
}

function drawWrappedLines(context, lines, x, baselineY, lineHeight) {
  lines.forEach((line, index) => {
    context.fillText(line, x, baselineY + index * lineHeight);
  });
  return lines.length * lineHeight;
}

function getInfoLayout(context, model) {
  const clientFontSize = 27;
  setFont(context, clientFontSize, 700);
  const clientLines = wrapText(context, model.clientName, CONTENT_WIDTH - 52);

  const labelY = 38;
  const clientY = 77;
  const clientLineHeight = 34;
  let cursorY = clientY + clientLines.length * clientLineHeight + 20;
  const secondRowY = cursorY;
  cursorY += 53;
  const tripRowY = model.tripLabel ? cursorY : null;
  if (model.tripLabel) cursorY += 49;
  const raffleRowY = model.raffleNumber ? cursorY : null;
  if (model.raffleNumber) cursorY += 62;
  const statusRowY = cursorY;
  cursorY += 48;

  return {
    clientFontSize,
    clientLines,
    clientLineHeight,
    labelY,
    clientY,
    secondRowY,
    tripRowY,
    statusRowY,
    raffleRowY,
    height: cursorY + 10,
  };
}

function drawInfoCard(context, model, top, layout) {
  const x = CANVAS_MARGIN;
  fillRoundedRect(context, x, top, CONTENT_WIDTH, layout.height, 18, COLORS.light, COLORS.border);

  const left = x + 26;
  const right = x + CONTENT_WIDTH / 2 + 20;

  drawLabel(context, "Cliente", left, top + layout.labelY);
  setFont(context, layout.clientFontSize, 700);
  context.fillStyle = COLORS.text;
  context.textAlign = "left";
  drawWrappedLines(
    context,
    layout.clientLines,
    left,
    top + layout.clientY,
    layout.clientLineHeight
  );

  drawLabel(context, "Cobrança prevista", left, top + layout.secondRowY);
  drawLabel(context, "Pagamento", right, top + layout.secondRowY);
  setFont(context, 25, 600);
  context.fillStyle = COLORS.text;
  context.textAlign = "left";
  context.fillText(model.dueDateText, left, top + layout.secondRowY + 30);
  context.fillText(String(model.paymentMethodText), right, top + layout.secondRowY + 30);

  if (layout.tripRowY !== null) {
    drawLabel(context, "Viagem / cidade", left, top + layout.tripRowY);
    setFont(context, 21, 600);
    context.fillStyle = COLORS.text;
    context.textAlign = "left";
    context.fillText(model.tripLabel, left, top + layout.tripRowY + 28);
  }

  if (layout.raffleRowY !== null) {
    drawLabel(context, "Sorteio " + model.raffleCity + " · Prêmio " + formatReceiptCurrency(model.rafflePrize), left, top + layout.raffleRowY);
    setFont(context, 27, 700);
    context.fillStyle = COLORS.navy;
    context.textAlign = "left";
    context.fillText("Número da sorte: " + model.raffleNumber, left, top + layout.raffleRowY + 31);
  }
  drawLabel(context, "Situação", left, top + layout.statusRowY);
  setFont(context, 18, 700);
  const statusWidth = context.measureText(model.status).width + 34;
  fillRoundedRect(context, left, top + layout.statusRowY + 8, statusWidth, 32, 8, COLORS.navy);
  context.fillStyle = COLORS.gold;
  context.textAlign = "left";
  context.fillText(model.status, left + 17, top + layout.statusRowY + 31);

  return top + layout.height;
}

function drawTableHeader(context, top, columns) {
  context.fillStyle = COLORS.navy;
  context.fillRect(CANVAS_MARGIN, top, CONTENT_WIDTH, 56);
  drawLabel(context, "Descrição", CANVAS_MARGIN + 16, top + 36, {
    color: COLORS.gold,
    size: 15,
    spacing: 1.4,
  });
  drawLabel(context, "Qtd.", columns.quantity.center, top + 36, {
    align: "center",
    color: COLORS.gold,
    size: 15,
    spacing: 1.4,
  });
  drawLabel(context, "Preço", columns.price.right, top + 36, {
    align: "right",
    color: COLORS.gold,
    size: 15,
    spacing: 1.4,
  });
  drawLabel(context, "Subtotal", columns.subtotal.right, top + 36, {
    align: "right",
    color: COLORS.gold,
    size: 15,
    spacing: 1.4,
  });
}

function drawTableRow(context, row, index, top, columns) {
  const isPerson = row.type === "person";
  const isSubtotal = row.type === "subtotal";
  const bodyText = isPerson
    ? `${row.name}${row.relationship ? ` · ${row.relationship}` : ""}`
    : isSubtotal
      ? `Subtotal · ${row.name}`
      : row.name;
  const fontSize = isPerson || isSubtotal ? 23 : 21;
  setFont(context, fontSize, isPerson || isSubtotal ? 700 : 500);
  const lines = wrapText(context, bodyText, columns.description.width - 30);
  const rowHeight = Math.max(58, lines.length * 28 + 22);
  const background = isSubtotal || index % 2 === 0 ? COLORS.light : COLORS.white;

  context.fillStyle = background;
  context.fillRect(CANVAS_MARGIN, top, CONTENT_WIDTH, rowHeight);
  context.strokeStyle = COLORS.border;
  context.lineWidth = 2;
  context.beginPath();
  context.moveTo(CANVAS_MARGIN, top + rowHeight);
  context.lineTo(CANVAS_MARGIN + CONTENT_WIDTH, top + rowHeight);
  context.stroke();

  context.fillStyle = COLORS.text;
  context.textAlign = "left";
  drawWrappedLines(context, lines, CANVAS_MARGIN + 16, top + 37, 28);

  if (isSubtotal) {
    setFont(context, 23, 700);
    context.textAlign = "right";
    context.fillText(
      formatReceiptCurrency(row.subtotal),
      columns.subtotal.right - 16,
      top + 37
    );
  } else if (!isPerson) {
    setFont(context, 21, 500);
    context.textAlign = "center";
    context.fillText(String(row.quantity), columns.quantity.center, top + 37);
    context.textAlign = "right";
    context.fillText(
      formatReceiptCurrency(row.unitPrice),
      columns.price.right - 16,
      top + 37
    );
    context.fillText(
      formatReceiptCurrency(row.subtotal),
      columns.subtotal.right - 16,
      top + 37
    );
  }

  return top + rowHeight;
}

function drawTotals(context, model, top) {
  const gap = 16;
  const widths = [334, 334, CONTENT_WIDTH - 668 - gap * 2];
  const values = [
    { label: "Total da compra", value: formatReceiptCurrency(model.total) },
    { label: "Valor recebido", value: formatReceiptCurrency(model.received) },
    {
      label: "Saldo pendente",
      value: formatReceiptCurrency(model.pending),
      pending: true,
    },
  ];
  let x = CANVAS_MARGIN;

  for (const [index, item] of values.entries()) {
    const width = widths[index];
    fillRoundedRect(
      context,
      x,
      top,
      width,
      120,
      16,
      item.pending ? COLORS.navy : COLORS.light,
      item.pending ? COLORS.navy : COLORS.border
    );
    drawLabel(context, item.label, x + 24, top + 38, {
      color: item.pending ? "#cbd5e1" : COLORS.muted,
      size: 14,
      spacing: 1.4,
    });
    setFont(context, item.pending ? 32 : 30, 700);
    context.fillStyle = item.pending ? COLORS.gold : COLORS.text;
    context.textAlign = "left";
    context.fillText(item.value, x + 24, top + 86);
    x += width + gap;
  }

  return top + 120;
}

function drawReceipt(context, model, layout, rows, columns, scale) {
  context.save();
  context.scale(scale, scale);
  context.fillStyle = COLORS.white;
  context.fillRect(0, 0, CANVAS_WIDTH, layout.height);

  context.globalAlpha = 0.055;
  setFont(context, 190, 800);
  context.fillStyle = COLORS.navy;
  context.textAlign = "center";
  context.fillText("RC", CANVAS_WIDTH / 2, layout.watermarkY);
  context.globalAlpha = 1;

  context.fillStyle = COLORS.navy;
  context.fillRect(0, 0, CANVAS_WIDTH, 154);
  context.fillStyle = COLORS.gold;
  context.fillRect(0, 150, CANVAS_WIDTH, 8);

  setFont(context, 58, 800);
  context.textAlign = "left";
  context.fillStyle = COLORS.white;
  context.fillText("R", 36, 82);
  context.fillStyle = COLORS.gold;
  context.fillText("C", 76, 82);
  context.strokeStyle = "rgba(201, 162, 39, 0.75)";
  context.lineWidth = 2;
  context.beginPath();
  context.moveTo(132, 28);
  context.lineTo(132, 96);
  context.stroke();

  setFont(context, 29, 700);
  context.fillStyle = COLORS.white;
  context.fillText("RC Confecções", 154, 57);
  setFont(context, 17, 700);
  context.fillStyle = COLORS.gold;
  drawTrackedText(context, "PREMIUM", 154, 84, 5);
  setFont(context, 16, 500);
  context.fillStyle = "rgba(255,255,255,0.78)";
  drawTrackedText(context, "QUALIDADE VOCÊ ENCONTRA AQUI", 36, 129, 2.4);

  drawLabel(context, "Recibo", CANVAS_WIDTH - 36, 48, {
    align: "right",
    color: COLORS.gold,
    size: 16,
    spacing: 4,
  });
  setFont(context, 29, 700);
  context.fillStyle = COLORS.white;
  context.textAlign = "right";
  context.fillText(`Nº ${model.receiptCode}`, CANVAS_WIDTH - 36, 88);

  const infoBottom = drawInfoCard(context, model, 184, layout.info);
  const tableTop = infoBottom + 28;
  drawTableHeader(context, tableTop, columns);

  let cursorY = tableTop + 56;
  rows.forEach((row, index) => {
    cursorY = drawTableRow(context, row, index, cursorY, columns);
  });

  const totalsTop = cursorY + 28;
  const totalsBottom = drawTotals(context, model, totalsTop);
  setFont(context, 21, 400);
  context.font = 'italic 400 21px "Poppins"';
  context.fillStyle = "#374151";
  context.textAlign = "center";
  const thanksLines = wrapText(
    context,
    "Agradecemos pela preferência e que Deus te abençoe.",
    CONTENT_WIDTH
  );
  const thanksTop = totalsBottom + 42;
  drawWrappedLines(context, thanksLines, CANVAS_WIDTH / 2, thanksTop, 30);

  const signatureTop = thanksTop + thanksLines.length * 30 + 36;
  context.font = '400 72px "Great Vibes", cursive';
  context.fillStyle = COLORS.navy;
  context.textAlign = "center";
  context.fillText("Robson Henrique", CANVAS_WIDTH / 2, signatureTop + 58);
  context.strokeStyle = COLORS.gold;
  context.lineWidth = 4;
  context.beginPath();
  context.moveTo(CANVAS_WIDTH * 0.2, signatureTop + 78);
  context.lineTo(CANVAS_WIDTH * 0.8, signatureTop + 78);
  context.stroke();
  setFont(context, 17, 400);
  context.fillStyle = "#4b5563";
  context.textAlign = "center";
  context.fillText(
    "Robson Henrique Pereira Fernandes · RC Confecções",
    CANVAS_WIDTH / 2,
    signatureTop + 111
  );

  const footerTop = layout.height - 14;
  context.fillStyle = COLORS.navy;
  context.fillRect(0, footerTop, CANVAS_WIDTH, 14);
  context.fillStyle = COLORS.gold;
  context.fillRect(0, footerTop, CANVAS_WIDTH, 5);
  context.restore();
}

function getReceiptImageFileName(receiptNumber) {
  const number = String(receiptNumber ?? "")
    .replace(/[^a-z\d]/gi, "")
    .slice(-6)
    .toUpperCase();
  return number
    ? `Recibo-RC-Confeccoes-${/^\d+$/.test(number) ? number.padStart(6, "0") : number}.png`
    : "Recibo-RC-Confeccoes.png";
}

function canvasToBlob(canvas, signal) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let timer;
    let abortHandler;
    const finish = (callback, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (abortHandler) signal.removeEventListener("abort", abortHandler);
      callback(value);
    };

    timer = setTimeout(() => {
      const error = new Error("Tempo esgotado ao codificar o PNG do recibo.");
      error.name = IMAGE_ENCODING_ERROR_NAME;
      finish(reject, error);
    }, PNG_ENCODING_TIMEOUT_MS);
    if (signal) {
      abortHandler = () => finish(reject, createAbortError());
      signal.addEventListener("abort", abortHandler, { once: true });
    }

    try {
      canvas.toBlob((blob) => {
        if (settled) return;
        if (signal?.aborted) {
          finish(reject, createAbortError());
        } else if (!blob) {
          const error = new Error("Falha ao codificar a imagem do recibo.");
          error.name = IMAGE_ENCODING_ERROR_NAME;
          finish(reject, error);
        } else {
          finish(resolve, blob);
        }
      }, "image/png");
    } catch (error) {
      finish(reject, error);
    }
  });
}

export async function buildReceiptImageFile({
  sale,
  receiptNumber,
  tripOptions = [],
  signal,
} = {}) {
  let canvas;
  let stage = "Carregando fontes locais";
  try {
    throwIfAborted(signal);
    await loadReceiptFonts(signal);

    stage = "Preparando dados da venda";
    const model = buildReceiptModel({ sale, receiptNumber, tripOptions });
    const measureCanvas = document.createElement("canvas");
    measureCanvas.width = CANVAS_WIDTH;
    measureCanvas.height = 1;
    const measureContext = measureCanvas.getContext("2d");
    if (!measureContext) throw new Error("Canvas 2D indisponível neste navegador.");

    setFont(measureContext, 21, 500);
    const rows = model.rows.length
      ? model.rows
      : [{ name: "Nenhum produto informado", quantity: "—", unitPrice: 0, subtotal: 0 }];
    const columns = {
      description: { width: 520 },
      quantity: { center: CANVAS_MARGIN + 570 },
      price: { right: CANVAS_MARGIN + 825 },
      subtotal: { right: CANVAS_MARGIN + CONTENT_WIDTH },
    };
    const rowHeights = rows.map((row) => {
      const label = row.type === "person"
        ? `${row.name}${row.relationship ? ` · ${row.relationship}` : ""}`
        : row.type === "subtotal"
          ? `Subtotal · ${row.name}`
          : row.name;
      setFont(
        measureContext,
        row.type === "person" || row.type === "subtotal" ? 23 : 21,
        row.type === "person" || row.type === "subtotal" ? 700 : 500
      );
      return Math.max(
        58,
        wrapText(measureContext, label, columns.description.width - 30).length * 28 + 22
      );
    });
    const info = getInfoLayout(measureContext, model);
    const infoBottom = 184 + info.height;
    const tableTop = infoBottom + 28;
    const rowsBottom = tableTop + 56 + rowHeights.reduce((sum, height) => sum + height, 0);
    const totalsTop = rowsBottom + 28;
    const thanksLines = wrapText(
      measureContext,
      "Agradecemos pela preferência e que Deus te abençoe.",
      CONTENT_WIDTH
    );
    const thanksTop = totalsTop + 120 + 42;
    const signatureTop = thanksTop + thanksLines.length * 30 + 36;
    const height = Math.ceil(signatureTop + 111 + 38);
    const scale = Math.min(
      1,
      Math.sqrt(MAX_IMAGE_PIXELS / (CANVAS_WIDTH * height)),
      MAX_IMAGE_DIMENSION / CANVAS_WIDTH,
      MAX_IMAGE_DIMENSION / height
    );
    if (!Number.isFinite(scale) || scale < 0.5) {
      throw new Error("Este recibo excede o tamanho seguro para gerar a imagem completa.");
    }

    stage = "Criando área da imagem";
    canvas = document.createElement("canvas");
    canvas.width = Math.floor(CANVAS_WIDTH * scale);
    canvas.height = Math.floor(height * scale);
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Canvas 2D indisponível neste navegador.");

    stage = "Desenhando recibo";
    drawReceipt(
      context,
      model,
      {
        height,
        info,
        watermarkY: tableTop + Math.min(300, rowsBottom - tableTop),
      },
      rows,
      columns,
      scale
    );
    throwIfAborted(signal);

    stage = "Codificando PNG";
    const blob = await canvasToBlob(canvas, signal);
    throwIfAborted(signal);

    stage = "Montando arquivo PNG";
    return new File([blob], getReceiptImageFileName(receiptNumber), {
      type: "image/png",
    });
  } catch (error) {
    if (signal?.aborted || error?.name === "AbortError") throw error;
    if (error?.stage) throw error;
    throw withImageStage(error, stage);
  } finally {
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
    }
  }
}


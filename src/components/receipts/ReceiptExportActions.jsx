import { useCallback, useEffect, useRef, useState } from "react";
import {
  canShareReceiptFile,
  downloadReceiptFile,
} from "./generateReceiptPdf";
import { buildReceiptImageFile } from "./generateReceiptImage.js";
import "./ReceiptExportActions.css";

const EMPTY_TRIP_OPTIONS = [];

export default function ReceiptExportActions({
  sale,
  tripOptions = EMPTY_TRIP_OPTIONS,
  onNotice,
}) {
  const activeOperationRef = useRef(null);
  const preparedFileRef = useRef(null);
  const resourceCleanupRef = useRef(new Set());
  const [status, setStatus] = useState("generating");
  const receiptNumber = String(sale.receiptNumber || sale.id || "");
  const busy = status === "generating" || status === "sharing";

  const prepareImage = useCallback(async () => {
    if (activeOperationRef.current) return;

    const operation = { controller: new AbortController() };
    activeOperationRef.current = operation;
    preparedFileRef.current = null;
    setStatus("generating");
    onNotice?.("");

    try {
      const file = await buildReceiptImageFile({
        sale,
        receiptNumber,
        tripOptions,
        signal: operation.controller.signal,
      });
      if (activeOperationRef.current !== operation) return;

      preparedFileRef.current = file;
      setStatus("ready");
      onNotice?.("");
    } catch (error) {
      if (operation.controller.signal.aborted) return;
      console.error("Erro ao gerar imagem do recibo:", error);
      setStatus("error");
      onNotice?.(
        `Falha na etapa ${error?.stage || "preparando a imagem"} ` +
        `(${error?.name || "Error"}): ${error?.message || "erro sem detalhes"}.`
      );
    } finally {
      if (activeOperationRef.current === operation) {
        activeOperationRef.current = null;
      }
    }
  }, [onNotice, receiptNumber, sale, tripOptions]);

  useEffect(() => {
    let disposed = false;
    const cleanupCallbacks = resourceCleanupRef.current;
    queueMicrotask(() => {
      if (!disposed) void prepareImage();
    });
    return () => {
      disposed = true;
      const operation = activeOperationRef.current;
      activeOperationRef.current = null;
      operation?.controller?.abort();
      preparedFileRef.current = null;
      cleanupCallbacks.forEach((cleanup) => cleanup());
      cleanupCallbacks.clear();
    };
  }, [prepareImage]);

  function saveFallback(file, message) {
    try {
      downloadReceiptFile(file, resourceCleanupRef.current);
      setStatus("ready");
      onNotice?.(message);
    } catch (error) {
      console.error("Erro ao salvar o recibo:", error);
      setStatus("ready");
      onNotice?.(`Não foi possível salvar o PNG (${error?.name || "Error"}).`);
    }
  }

  async function finishShare(sharePromise, file, operation) {
    try {
      await sharePromise;
      if (activeOperationRef.current !== operation) return;
      setStatus("ready");
      onNotice?.("");
    } catch (error) {
      if (activeOperationRef.current !== operation) return;
      setStatus("ready");
      if (error?.name === "AbortError") {
        onNotice?.("Compartilhamento cancelado. A imagem continua pronta para enviar.");
        return;
      }

      console.error("Erro ao compartilhar recibo:", error);
      saveFallback(
        file,
        `O compartilhamento falhou (${error?.name || "Error"}). O mesmo PNG foi salvo para você enviar.`
      );
    } finally {
      if (activeOperationRef.current === operation) {
        activeOperationRef.current = null;
      }
    }
  }

  function sharePreparedImage(file) {
    let canShare;
    try {
      canShare = canShareReceiptFile(file);
    } catch (error) {
      console.error("Erro ao verificar compartilhamento do recibo:", error);
      saveFallback(
        file,
        `O compartilhamento não pôde ser verificado (${error?.name || "Error"}). O PNG foi salvo.`
      );
      return;
    }

    if (!canShare) {
      saveFallback(
        file,
        "Este navegador não aceita compartilhar o arquivo. O PNG foi salvo para você enviar."
      );
      return;
    }

    let sharePromise;
    try {
      sharePromise = navigator.share({ files: [file] });
    } catch (error) {
      console.error("Erro ao abrir o compartilhamento do recibo:", error);
      saveFallback(
        file,
        `O compartilhamento falhou (${error?.name || "Error"}). O mesmo PNG foi salvo.`
      );
      return;
    }

    const operation = {};
    activeOperationRef.current = operation;
    setStatus("sharing");
    onNotice?.("");
    void finishShare(Promise.resolve(sharePromise), file, operation);
  }

  function handleSendReceipt() {
    if (activeOperationRef.current) return;

    const file = preparedFileRef.current;
    if (file) {
      sharePreparedImage(file);
      return;
    }

    if (status === "error") void prepareImage();
  }

  const label = status === "generating"
    ? "Preparando recibo…"
    : status === "sharing"
      ? "Abrindo compartilhamento..."
      : status === "error"
        ? "Tentar novamente"
        : "Enviar recibo";

  return (
    <button
      className="rcp-image-action"
      type="button"
      disabled={busy}
      aria-busy={busy}
      onClick={handleSendReceipt}
    >
      {label}
    </button>
  );
}

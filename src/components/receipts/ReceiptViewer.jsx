import { useCallback, useState } from "react";
import { createPortal } from "react-dom";
import ReceiptTemplate from "./ReceiptTemplate";
import ReceiptExportActions from "./ReceiptExportActions.jsx";
import "./ReceiptViewer.css";

const EMPTY_TRIP_OPTIONS = [];

export default function ReceiptViewer({
  sale,
  onClose,
  tripOptions = EMPTY_TRIP_OPTIONS,
}) {
  const receiptKey = sale.id || sale.receiptNumber || "";
  const [noticeState, setNoticeState] = useState({ key: "", message: "" });
  const notice = noticeState.key === receiptKey ? noticeState.message : "";
  const setNotice = useCallback(
    (message) => setNoticeState({ key: receiptKey, message }),
    [receiptKey]
  );

  return createPortal(
    <div className="receipt-viewer-overlay" role="presentation">
      <section
        className="receipt-viewer"
        role="dialog"
        aria-modal="true"
        aria-label="Visualizar recibo"
      >
        <header className="receipt-viewer-header">
          <strong>Visualizar recibo</strong>
          <button
            className="receipt-viewer-close"
            type="button"
            onClick={onClose}
            aria-label="Fechar recibo"
          >
            ×
          </button>
        </header>

        <div className="receipt-viewer-preview">
          <ReceiptTemplate
            tripOptions={tripOptions}
            layout="continuous"
            sale={sale}
            receiptNumber={sale.receiptNumber}
            companyName="RC Confecções"
          />
        </div>

        <footer className="receipt-viewer-actions receipt-viewer-actions-image-only">
          <ReceiptExportActions
            key={receiptKey}
            sale={sale}
            tripOptions={tripOptions}
            onNotice={setNotice}
          />
        </footer>
        {notice && (
          <p className="receipt-viewer-notice" role="status">
            {notice}
          </p>
        )}
      </section>
    </div>,
    document.body
  );
}

import { forwardRef } from 'react';
import { buildReceiptModel, formatReceiptCurrency } from './receiptModel.js';
import './ReceiptTemplate.css';

const SINGLE_PAGE_ROWS = 9;
const FIRST_PAGE_ROWS = 15;
const NEXT_PAGE_ROWS = 22;
const LAST_PAGE_ROWS = 11;

// Divide os produtos em páginas A5; o fechamento (totais e assinatura) vai sempre na última.
function paginateRows(rows, hasRaffle = false) {
  if (rows.length <= SINGLE_PAGE_ROWS - (hasRaffle ? 2 : 0)) {
    return [{ rows, closing: true }];
  }

  const rest = [...rows];
  const pages = [{ rows: rest.splice(0, FIRST_PAGE_ROWS - (hasRaffle ? 2 : 0)), closing: false }];

  while (rest.length > LAST_PAGE_ROWS) {
    pages.push({ rows: rest.splice(0, NEXT_PAGE_ROWS), closing: false });
  }

  pages.push({ rows: rest, closing: true });
  return pages;
}

const ReceiptTemplate = forwardRef(function ReceiptTemplate(
  {
    sale = {},
    tripOptions = [],
    receiptNumber,
    companyName = 'RC Confecções',
    layout = 'pages',
  },
  ref
) {
  const {
    clientName,
    raffleNumber,
    raffleCity,
    rafflePrize,
    dueDateText,
    paymentMethodText,
    tripLabel,
    status,
    receiptCode,
    rows,
    total,
    received,
    pending,
  } = buildReceiptModel({ sale, tripOptions, receiptNumber });
  const pages = layout === 'continuous' ? [{ rows, closing: true }] : paginateRows(rows, Boolean(raffleNumber));

  return (
    <div className="rcp-wrapper">
      <div ref={ref} id={layout === 'continuous' ? 'rc-receipt-image-template' : 'rc-receipt-template'}
        className={`rcp-doc${layout === 'continuous' ? ' rcp-continuous' : ''}`}>
        {pages.map((page, pageIndex) => (
          <div className="rcp-page" key={pageIndex} data-rcp-page={pageIndex}>
            <div className="rcp-watermark" aria-hidden="true">
              <span>R</span>
              <span>C</span>
            </div>

            <div className="rcp-content">
              {pageIndex === 0 ? (
                <>
                  <header className="rcp-header">
                    <div className="rcp-brand">
                      <div className="rcp-logo" aria-label="RC Confecções">
                        <span>R</span>
                        <span>C</span>
                      </div>

                      <div className="rcp-brand-text">
                        <strong>{companyName}</strong>
                        <em>PREMIUM</em>
                      </div>
                    </div>

                    <div className="rcp-receipt-id">
                      <span>RECIBO</span>
                      <strong>Nº {receiptCode}</strong>
                    </div>

                    <p className="rcp-slogan">Qualidade você encontra aqui</p>
                  </header>

                  <div className="rcp-info">
                    {raffleNumber && (
                      <div className="rcp-info-cell rcp-info-wide" style={{background:"#fff6dd",padding:8,borderRadius:6}}>
                        <span>Sorteio {raffleCity} · Prêmio {formatReceiptCurrency(rafflePrize)}</span>
                        <strong>Número da sorte: {raffleNumber}</strong>
                      </div>
                    )}
                    <div className="rcp-info-cell rcp-info-wide">
                      <span>Cliente</span>
                      <strong>{clientName}</strong>
                    </div>

                    <div className="rcp-info-cell">
                      <span>Cobrança prevista</span>
                      <strong>{dueDateText}</strong>
                    </div>

                    <div className="rcp-info-cell">
                      <span>Pagamento</span>
                      <strong>{paymentMethodText}</strong>
                    </div>

                    {tripLabel && (
                      <div className="rcp-info-cell">
                        <span>Viagem / cidade</span>
                        <strong>{tripLabel}</strong>
                      </div>
                    )}

                    <div className="rcp-info-cell">
                      <span>Situação</span>
                      <strong className={`rcp-status rcp-status-${status.toLowerCase()}`}>
                        {status}
                      </strong>
                    </div>
                  </div>
                </>
              ) : (
                <header className="rcp-header rcp-header-small">
                  <strong>{companyName} <em>PREMIUM</em></strong>
                  <span>Recibo Nº {receiptCode}</span>
                </header>
              )}

              {(page.rows.length > 0 || (pageIndex === 0 && rows.length === 0)) && (
                <table className="rcp-table">
                  <thead>
                    <tr>
                      <th>Descrição</th>
                      <th>Qtd.</th>
                      <th>Preço</th>
                      <th>Subtotal</th>
                    </tr>
                  </thead>

                  <tbody>
                    {page.rows.length > 0 ? (
                      page.rows.map((row) => (
                        <tr key={row.key}>
                          {row.type === 'person' ? <td colSpan={4}><strong>{row.name}{row.relationship ? ` · ${row.relationship}` : ''}</strong></td>
                            : row.type === 'subtotal' ? <>
                              <td colSpan={3}><strong>Subtotal · {row.name}</strong></td><td><strong>{formatReceiptCurrency(row.subtotal)}</strong></td>
                            </> : <>
                              <td>{row.name}</td>
                              <td>{row.quantity}</td>
                              <td>{formatReceiptCurrency(row.unitPrice)}</td>
                              <td>{formatReceiptCurrency(row.subtotal)}</td>
                            </>}
                        </tr>
                      ))
                    ) : (
                      <tr>
                        <td>Nenhum produto informado</td>
                        <td>—</td>
                        <td>{formatReceiptCurrency(0)}</td>
                        <td>{formatReceiptCurrency(0)}</td>
                      </tr>
                    )}
                  </tbody>
                </table>
              )}

              {page.closing && (
                <>
                  <div className="rcp-totals">
                    <div className="rcp-total-box">
                      <span>Total da compra</span>
                      <strong>{formatReceiptCurrency(total)}</strong>
                    </div>

                    <div className="rcp-total-box">
                      <span>Valor recebido</span>
                      <strong>{formatReceiptCurrency(received)}</strong>
                    </div>

                    <div className="rcp-total-box rcp-total-pending">
                      <span>Saldo pendente</span>
                      <strong>{formatReceiptCurrency(pending)}</strong>
                    </div>
                  </div>

                  <p className="rcp-thanks">
                    Agradecemos pela preferência e que Deus te abençoe.
                  </p>

                  <div className="rcp-signature-area">
                    <div className="rcp-signature">Robson Henrique</div>
                    <div className="rcp-signature-line" />
                    <span>Robson Henrique Pereira Fernandes · {companyName}</span>
                  </div>
                </>
              )}
            </div>

            <div className="rcp-footer-bar" aria-hidden="true" />

            {pages.length > 1 && (
              <div className="rcp-page-number">
                Página {pageIndex + 1} de {pages.length}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
});

export default ReceiptTemplate;


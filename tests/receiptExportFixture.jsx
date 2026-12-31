import { useState } from "react";
import { createRoot } from "react-dom/client";
import "../src/components/PageHeader.css";
import ReceiptViewer from "../src/components/receipts/ReceiptViewer.jsx";

const people = [
  { id: "person-a", name: "Pessoa A", relationship: "Filha" },
  { id: "person-b", name: "Pessoa B", relationship: "Filho" },
];

const itemCount = new URLSearchParams(window.location.search).has("stress")
  ? 100
  : 12;
const imageOnly = new URLSearchParams(window.location.search).has("image-only");
const simpleReceipt = new URLSearchParams(window.location.search).has("simple");
function createReceiptItems(isSimple) {
  if (!imageOnly) {
    return Array.from({ length: itemCount }, (_, index) => ({
      id: `item-${index + 1}`,
      name: `Produto de teste ${index + 1}`,
      quantity: 1,
      price: 960 / itemCount,
      subtotal: 960 / itemCount,
      personId: index < itemCount / 2 ? "person-a" : "person-b",
    }));
  }

  if (isSimple) {
    return [
      { id: "item-1", name: "Blusa de teste", quantity: 2, price: 480, subtotal: 960 },
    ];
  }

  return [
      { id: "item-1", name: "Produto do grupo A", quantity: 1, price: 470, subtotal: 470, personId: "person-a" },
      { id: "item-2", name: "Produto do grupo B", quantity: 1, price: 490, subtotal: 490, personId: "person-b" },
  ];
}

function createSale(isSimple) {
  const identity = isSimple ? "SIMPLE2" : "EIU5AP";
  return {
    id: identity,
    receiptNumber: identity,
    clientName: isSimple ? "Cliente simples de teste" : "Stefânia pereira guajajara",
    paymentMethod: "prazo",
    dueDate: "2026-12-30",
    total: 960,
    amountPaid: 0,
    people: isSimple ? [] : people,
    items: createReceiptItems(isSimple),
  };
}

export function ReceiptExportFixture() {
  const [open, setOpen] = useState(false);
  const [isSimple, setIsSimple] = useState(simpleReceipt);
  const sale = createSale(isSimple);

  return (
    <>
      <main className="app-main">
        <div className="rc-ph">
          <h1 className="rc-ph-title">Cabeçalho de teste</h1>
        </div>
      </main>
      <button type="button" onClick={() => setOpen(true)}>
        Abrir recibo
      </button>
      <button type="button" onClick={() => setIsSimple((current) => !current)}>
        Trocar venda
      </button>
      {open && (
        <ReceiptViewer
          sale={sale}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}

createRoot(document.getElementById("root")).render(<ReceiptExportFixture />);

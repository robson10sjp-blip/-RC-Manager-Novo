import { createContext, useContext, useMemo } from "react";

export const OfflineSalesContext = createContext(null);

export function useOfflineSales() {
  return useContext(OfflineSalesContext);
}

export function useOfflineProducts(products) {
  const { stock } = useOfflineSales();
  return useMemo(() => products.map((product) => ({
    ...product,
    quantity: stock.get(product.id) ?? product.quantity,
  })), [products, stock]);
}

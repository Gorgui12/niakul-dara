"use client";

import { useState, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createClient } from "@nakul/api-client";
import { ApiProvider } from "@nakul/ui";
import { CartProvider } from "@/cart";
import { FavoritesProvider } from "@/favorites";

export function Providers({ children }: { children: ReactNode }) {
  const [qc] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } } }));
  const [client] = useState(() => createClient()); // baseUrl "" : appels relatifs, proxifiés vers l'API par next.config
  return (
    <QueryClientProvider client={qc}>
      <ApiProvider client={client}>
        <CartProvider><FavoritesProvider>{children}</FavoritesProvider></CartProvider>
      </ApiProvider>
    </QueryClientProvider>
  );
}

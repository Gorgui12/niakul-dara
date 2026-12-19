import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter } from "react-router-dom";
import { createClient } from "@nakul/api-client";
import { ApiProvider } from "@nakul/ui";
import { App } from "./App.js";
import "./index.css";

const qc = new QueryClient({ defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } } });
const api = createClient({ baseUrl: import.meta.env.VITE_API_URL ?? "" });
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={qc}>
      <ApiProvider client={api}>
        <BrowserRouter><App /></BrowserRouter>
      </ApiProvider>
    </QueryClientProvider>
  </StrictMode>,
);

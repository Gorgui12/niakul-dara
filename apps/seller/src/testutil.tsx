import type { ReactElement } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { render } from "@testing-library/react";
import { createClient } from "@nakul/api-client";
import { ApiProvider } from "@nakul/ui";


type Handler = (init: RequestInit | undefined, url: string) => { status?: number; body: unknown };
/** Faux serveur : route "METHOD /chemin" → réponse. Les appels sont enregistrés pour les assertions. */
export function fakeServer(routes: Record<string, Handler>) {
  const calls: Array<{ key: string; init: RequestInit | undefined; url: string }> = [];
  const fetchFn = (async (url: string, init?: RequestInit) => {
    const path = url.split("?")[0]!;
    const key = `${init?.method ?? "GET"} ${path}`;
    calls.push({ key, init, url });
    const h = routes[key];
    if (!h) return new Response(JSON.stringify({ error: { code: "NOT_FOUND", message: `non géré: ${key}` } }), { status: 404 });
    const r = h(init, url);
    return new Response(JSON.stringify(r.body), { status: r.status ?? 200 });
  }) as typeof fetch;
  return { fetchFn, calls };
}

export function renderApp(ui: ReactElement, fetchFn: typeof fetch, path = "/") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <ApiProvider client={createClient({ fetch: fetchFn })}>
        <MemoryRouter initialEntries={[path]}>{ui}</MemoryRouter>
      </ApiProvider>
    </QueryClientProvider>,
  );
}

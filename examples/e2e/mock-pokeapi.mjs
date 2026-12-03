import fixture from "./fixtures/pokemon-data.json" with { type: "json" };

const originalFetch = globalThis.fetch.bind(globalThis);

globalThis.fetch = async (input, init) => {
  const requestUrl = input instanceof Request ? input.url : String(input);
  const url = new URL(requestUrl);

  if (url.origin !== "https://pokeapi.co") {
    return originalFetch(input, init);
  }

  const signal = init?.signal ?? (input instanceof Request ? input.signal : undefined);
  signal?.throwIfAborted();

  if (url.pathname === "/api/v2/pokemon/") {
    return Response.json(fixture.catalog, {
      headers: { "cache-control": "no-store" },
    });
  }

  const detailMatch = url.pathname.match(/^\/api\/v2\/pokemon\/(\d+)\/$/);
  if (detailMatch) {
    const pokemon = fixture.details[detailMatch[1]];
    if (pokemon) {
      return Response.json(pokemon, {
        headers: { "cache-control": "no-store" },
      });
    }
  }

  return new Response("Not found", {
    status: 404,
    headers: { "content-type": "text/plain" },
  });
};

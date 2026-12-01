import { getRequestContext } from "vynn/server";

export async function inspectRequest(id: string) {
  "use server";

  const context = getRequestContext();
  context.locals.set("request-id", id);

  await new Promise<void>((resolve) => {
    setTimeout(resolve, id === "slow" ? 80 : 5);
  });

  return {
    id,
    localId: context.locals.get<string>("request-id") ?? null,
  };
}

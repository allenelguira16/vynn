import { resolve } from "node:path";

import { transformServerFunctions } from "../../src/server-functions/index.ts";

export const root = resolve("project");
export const actionsModuleId = resolve(root, "actions.ts");

export function transform(
  source: string,
  id = actionsModuleId,
  target: "client" | "server" = "client",
  runtimeModule?: string,
) {
  return transformServerFunctions(source, id, {
    root,
    target,
    ...(runtimeModule ? { runtimeModule } : {}),
  });
}

export const actionSource = `export const loadUser = async (id: string) => {
  "use server";
  return await getUser(id);
};`;

import { describe, expect, it } from "vitest";
import { transformServerFunctions } from "../src/compiler/index.js";

describe("VRE2 server-function compiler", () => {
  const root = "/project";
  const id = "/project/src/actions.ts";

  it("emits client RPC references for function-level use server directives", () => {
    const result = transformServerFunctions(
      'export async function save(value) { "use server"; return value; }',
      id,
      { root, target: "client" }
    );

    expect(result).not.toBeNull();
    expect(result!.code).toContain('from "@vynn-new/server-functions/client"');
    expect(result!.code).toContain("__vynnCreateServerReference");
    expect(result!.functions).toHaveLength(1);
    expect(result!.functions[0]!.id).toMatch(/^vynn_[a-f0-9]{20}$/);
    expect(result!.functions[0]!.moduleId).toBe(id);
  });

  it("extracts server implementations for the server target", () => {
    const result = transformServerFunctions(
      'export async function save(value) { "use server"; return value; }',
      id,
      { root, target: "server" }
    );

    expect(result).not.toBeNull();
    expect(result!.code).toContain('from "@vynn-new/server-functions/server"');
    expect(result!.code).toContain("export async function __vynn_server_fn_");
    expect(result!.code).not.toContain('"use server"');
  });

  it("ignores modules without a server directive", () => {
    expect(
      transformServerFunctions("export const value = 1;", id, { root, target: "client" })
    ).toBeNull();
  });
});

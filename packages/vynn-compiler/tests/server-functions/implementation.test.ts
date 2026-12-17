import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { actionSource, actionsModuleId, root, transform } from "./test-utils.ts";

  describe("server implementation output", () => {
    it("extracts the implementation and registers it with the server runtime", () => {
      const result = transform(actionSource, undefined, "server");

      expect(result?.code).toContain('from "@@vynn/server/server-functions"');
      expect(result?.code).toContain("__vynnCreateServerReference(");
      expect(result?.code).toContain("export async function __vynn_server_fn_");
      expect(result?.code).toContain("return await getUser(id)");
      expect(result?.code).not.toContain('"use server"');
      expect(result?.map).toBeNull();
    });

    it("supports a build-tool supplied runtime module", () => {
      const result = transform(
        actionSource,
        actionsModuleId,
        "client",
        "virtual:@vynn/server-functions/runtime",
      );

      expect(result?.code).toContain('from "virtual:@vynn/server-functions/runtime"');
    });

    it("rejects file-level server directives with a useful error", () => {
      expect(() =>
        transform('"use server"; export function load() { return true; }'),
      ).toThrow(/File-level "use server" is not supported yet/);
    });

    it("rejects nested server-function boundaries", () => {
      const source = `export const outer = () => {
        "use server";
        return () => {
          "use server";
          return true;
        };
      };`;

      expect(() => transform(source, undefined, "server")).toThrow(
        /cannot contain another server-marked function/,
      );
    });

    it("rejects generator server functions", () => {
      const source = `export function* values() {
        "use server";
        yield 1;
      }`;

      expect(() => transform(source, undefined, "server")).toThrow(
        /Generator functions are not supported/,
      );
    });

    it("rejects server functions outside the configured project root", () => {
      expect(() =>
        transform(actionSource, resolve(root, "../other/actions.ts"), "server"),
      ).toThrow(/must be declared inside the project root/);
    });
  });

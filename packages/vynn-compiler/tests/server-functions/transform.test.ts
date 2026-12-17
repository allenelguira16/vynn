import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { actionSource, actionsModuleId, root, transform } from "./test-utils.ts";

  describe("module detection and metadata", () => {
    it("ignores source files that do not contain a server directive", () => {
      expect(transform("export const value = 1;")).toBeNull();
      expect(transform('const message = "use server";')).toBeNull();
    });

    it("ignores files with unsupported extensions", () => {
      expect(transform(actionSource, resolve(root, "readme.md"))).toBeNull();
    });

    it("creates deterministic client references and metadata", () => {
      const first = transform(actionSource);
      const second = transform(actionSource);

      expect(first?.code).toContain('from "@@vynn/client/server-functions"');
      expect(first?.code).toContain("__vynnCreateServerReference");
      expect(first?.code).not.toContain('"use server"');
      expect(first?.functions).toHaveLength(1);
      expect(first?.functions[0]).toMatchObject({
        moduleId: actionsModuleId,
      });
      expect(first?.functions[0].exportName).toMatch(/^__vynn_server_fn_[a-f0-9]{20}$/);
      expect(first?.functions[0].id).toMatch(/^vynn_[a-f0-9]{20}$/);
      expect(first?.functions[0].id).toBe(second?.functions[0].id);
    });

    it("uses module-relative identity and strips query strings from module IDs", () => {
      const plain = transform(actionSource, actionsModuleId);
      const queried = transform(actionSource, `${actionsModuleId}?import`);

      expect(queried?.functions[0].id).toBe(plain?.functions[0].id);
      expect(queried?.functions[0].moduleId).toBe(actionsModuleId);
    });

    it("assigns distinct stable IDs to multiple server functions", () => {
      const source = `export const first = () => {
        "use server";
        return 1;
      };
      export const second = () => {
        "use server";
        return 2;
      };`;

      const result = transform(source);

      expect(result?.functions).toHaveLength(2);
      expect(result?.functions[0].id).not.toBe(result?.functions[1].id);
      expect(result?.functions[0].exportName).toMatch(/^__vynn_server_fn_[a-f0-9]{20}$/);
      expect(result?.functions[1].exportName).toMatch(/^__vynn_server_fn_[a-f0-9]{20}$/);
      expect(result?.functions[0].exportName).not.toBe(result?.functions[1].exportName);
    });
  });

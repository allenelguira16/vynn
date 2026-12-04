import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { transformServerFunctions } from "../../src/server-functions/index.ts";

const root = resolve("project");
const actionsModuleId = resolve(root, "actions.ts");

function transform(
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

const actionSource = `export const loadUser = async (id: string) => {
  "use server";
  return await getUser(id);
};`;

describe("server-function compiler", () => {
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

      expect(first?.code).toContain('from "vynn/server-functions/client"');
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

  describe("server implementation output", () => {
    it("extracts the implementation and registers it with the server runtime", () => {
      const result = transform(actionSource, undefined, "server");

      expect(result?.code).toContain('from "vynn/server-functions/server"');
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
        "virtual:vynn/server-functions/runtime",
      );

      expect(result?.code).toContain('from "virtual:vynn/server-functions/runtime"');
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

  describe("lexical captures", () => {
    it("serializes values captured from the enclosing scope", () => {
      const source = `export const makeAction = (tenantId: string) => async (userId: string) => {
        "use server";
        return \`\${tenantId}:\${userId}\`;
      };`;

      const client = transform(source);
      const server = transform(source, undefined, "server");

      expect(client?.code).toContain("() => [tenantId]");
      expect(server?.code).toMatch(/__vynn_captures_[a-f0-9]{20}, userId: string/);
      expect(server?.code).toMatch(/const __VYNN_CAPTURE_[a-f0-9]{20}_0 = __vynn_captures_[a-f0-9]{20}\[0\]/);
      expect(server?.code).toMatch(/return `\$\{__VYNN_CAPTURE_[a-f0-9]{20}_0\}:\$\{userId\}`/);
    });

    it("rewrites captured identifiers in object shorthand properties", () => {
      const source = `export const makeAction = (tenantId: string) => () => {
        "use server";
        return { tenantId };
      };`;

      const server = transform(source, undefined, "server");

      expect(server?.code).toMatch(
        /return \{ tenantId: __VYNN_CAPTURE_[a-f0-9]{20}_0 \}/,
      );
    });

    it("rewrites captured values in parameter default expressions", () => {
      const source = `export const makeAction = (tenantId: string) => (userId = tenantId) => {
        "use server";
        return userId;
      };`;

      const client = transform(source);
      const server = transform(source, undefined, "server");

      expect(client?.code).toContain("() => [tenantId]");
      expect(server?.code).toMatch(/userId = __vynn_captures_[a-f0-9]{20}\[0\]/);
    });

    it("finds captures through TypeScript expression wrappers", () => {
      const source = `export const makeAction = (tenantId: string) => () => {
        "use server";
        return (tenantId as string).toUpperCase();
      };`;

      expect(transform(source)?.code).toContain("() => [tenantId]");
    });

    it("does not capture a local variable that shadows an outer binding", () => {
      const source = `export const makeAction = (tenantId: string) => () => {
        "use server";
        const tenantId = "local";
        return tenantId;
      };`;

      expect(transform(source)?.code).toContain("() => []");
    });

    it("does not capture module-level bindings or globals", () => {
      const moduleBinding = `const prefix = "user";
      export const action = (id: string) => () => {
        "use server";
        return prefix + id + Math.random();
      };`;
      const globalOnly = `export async function action(id: string) {
        "use server";
        return id + Math.random();
      }`;

      expect(transform(moduleBinding)?.code).toContain("() => [id]");
      expect(transform(globalOnly)?.code).toContain("() => []");
    });

    it("does not serialize lexical this from an arrow function", () => {
      const source = `export const action = () => {
        "use server";
        return this;
      };`;

      const client = transform(source);
      const server = transform(source, undefined, "server");

      expect(client?.code).toContain("() => []");
      expect(server?.code).toContain("return this");
    });

    it("rejects super references in extracted functions", () => {
      const source = `export class Actions {
        create() {
          return () => {
            "use server";
            return super.toString();
          };
        }
      }`;

      expect(() => transform(source, undefined, "server")).toThrow(
        /'super' cannot be used inside an extracted server function/,
      );
    });

    it("rejects dynamic this and arguments in regular functions", () => {
      const thisSource = `export const action = function () {
        "use server";
        return this.value;
      };`;
      const argumentsSource = `export const action = function (value: string) {
        "use server";
        return arguments[0];
      };`;

      expect(() => transform(thisSource, undefined, "server")).toThrow(
        /Dynamic 'this' inside a server function is not supported/,
      );
      expect(() => transform(argumentsSource, undefined, "server")).toThrow(
        /'arguments' inside a server function is not supported/,
      );
    });

    it("rejects reassignment of captured variables", () => {
      const source = `export const makeAction = (count: number) => () => {
        "use server";
        count += 1;
        return count;
      };`;

      expect(() => transform(source, undefined, "server")).toThrow(
        /Captured variable 'count' cannot be reassigned/,
      );
    });


    it("preserves generic types on extracted default-exported functions", () => {
      const source = `export default function load<T>(value: T) {
        "use server";
        return value;
      }`;

      const result = transform(source, undefined, "server");

      expect(result?.code).toContain("export default load;");
      expect(result?.code).toMatch(/export function __vynn_server_fn_[a-f0-9]{20}<T>/);
      expect(result?.code).toContain("value: T");
    });

    it("rewrites non-exported function declarations in place", () => {
      const source = `function load(value: string) {
        "use server";
        return value;
      }`;

      const result = transform(source);

      expect(result?.code).toMatch(/const load = __vynnCreateServerReference\(/);
      expect(result?.code).not.toContain("function load(");
    });

    it("captures lexical this and arguments used by a nested arrow", () => {
      const source = `class Actions {
        create(prefix: string) {
          const action = (name: string) => {
            "use server";
            return this.label + arguments[0] + prefix + name;
          };
          return action;
        }
      }`;

      const result = transform(source);

      expect(result?.code).toContain(
        "() => [this, Array.prototype.slice.call(arguments), prefix]",
      );
    });

    it("keeps this and arguments owned by a nested regular function", () => {
      const source = `export const makeAction = () => () => {
        "use server";
        return function nested() {
          return this.value + arguments[0];
        };
      };`;

      const result = transform(source, undefined, "server");

      expect(result?.code).toContain("() => []");
      expect(result?.code).toContain("function nested()");
    });

    it("captures variables declared with var in an enclosing function", () => {
      const source = `function makeAction() {
        if (true) {
          var tenant = "north";
        }

        return () => {
          "use server";
          return tenant;
        };
      }`;

      expect(transform(source)?.code).toContain("() => [tenant]");
    });

    it("captures bindings from an enclosing destructuring pattern", () => {
      const source = `export const makeAction = (session: any) => {
        const { tenantId, teamId } = session;
        return () => {
          "use server";
          const copy = { tenantId, teamId };
          return copy.tenantId + copy.teamId;
        };
      };`;

      const result = transform(source, undefined, "server");

      expect(result?.code).toContain("() => [tenantId, teamId]");
      expect(result?.code).toContain("tenantId: __VYNN_CAPTURE_");
      expect(result?.code).toContain("teamId: __VYNN_CAPTURE_");
    });

    it("does not treat object keys or noncomputed member names as captures", () => {
      const source = `export const makeAction = (config: any) => () => {
        "use server";
        return { label: config.name, [config.key]: config.value };
      };`;

      expect(transform(source)?.code).toContain("() => [config]");
    });

    it("recognizes use server only in the function directive prologue", () => {
      const source = `export const ignored = () => {
        const value = 1;
        "use server";
        return value;
      };
      export const action = () => {
        "use strict";
        "use server";
        return true;
      };`;

      const result = transform(source);

      expect(result?.functions).toHaveLength(1);
      expect(result?.code).toContain("ignored");
      expect(result?.code).toContain("__vynnCreateServerReference");
    });

    it("does not capture imported bindings but still captures enclosing parameters", () => {
      const source = `import { getUser } from "./users";
      export const action = (id: string) => () => {
        "use server";
        return getUser(id);
      };`;

      expect(transform(source)?.code).toContain("() => [id]");
    });


    it.each(["js", "jsx", "ts", "tsx", "mts", "cts"])(
      "parses server functions from .%s modules",
      (extension) => {
        const source = `export const action = (id) => {
          "use server";
          return id;
        };`;

        const result = transform(source, resolve(root, `actions.${extension}`));

        expect(result?.functions).toHaveLength(1);
      },
    );

    it("reports syntax errors with the module ID", () => {
      const source = `const broken = ;
        export const action = () => {
          "use server";
          return true;
        };`;

      expect(() => transform(source)).toThrow(/Could not parse/);
    });

    it("avoids collisions with generated capture identifiers", () => {
      const digest = createHash("sha256")
        .update("actions.ts#0")
        .digest("hex")
        .slice(0, 20);
      const capturesParameter = `__vynn_captures_${digest}`;
      const captureAlias = `__VYNN_CAPTURE_${digest}_0`;
      const source = `export const makeAction = (tenantId: string) => {
        const ${capturesParameter} = "existing parameter name";
        const ${captureAlias} = "existing alias name";

        return () => {
          "use server";
          return tenantId;
        };
      };`;

      const result = transform(source, undefined, "server");

      expect(result?.code).toContain(`${capturesParameter}_1`);
      expect(result?.code).toContain(`${captureAlias}_1`);
    });

    it.each(["of", "in"])(
      "rejects reassignment of captured values in for-%s loops",
      (operator) => {
        const source = `export const makeAction = (count: number) => () => {
          "use server";
          for (count ${operator} values) {
            console.log(count);
          }
          return count;
        };`;

        expect(() => transform(source, undefined, "server")).toThrow(
          /Captured variable 'count' cannot be reassigned/,
        );
      },
    );

    it("rejects reassignment of captured values in array patterns", () => {
      const source = `export const makeAction = (count: number) => () => {
        "use server";
        [count] = values;
        return count;
      };`;

      expect(() => transform(source, undefined, "server")).toThrow(
        /Captured variable 'count' cannot be reassigned/,
      );
    });

    it("allows mutation of a property on a captured object", () => {
      const source = `export const makeAction = (settings: { count: number }) => () => {
        "use server";
        settings.count += 1;
        return settings.count;
      };`;

      expect(transform(source, undefined, "server")?.code).toContain("() => [settings]");
    });

    it("captures bindings from nested destructuring and rest parameter patterns", () => {
      const source = `export const makeAction = (
        { tenantId, nested: { region }, ...settings }: any,
        [, teamId, ...members]: any[],
      ) => () => {
        "use server";
        return [tenantId, region, settings, teamId, members];
      };`;

      const result = transform(source);

      expect(result?.code).toContain(
        "() => [tenantId, region, settings, teamId, members]",
      );
    });

    it("captures TypeScript constructor parameter properties", () => {
      const source = `export class Actions {
        constructor(public tenantId: string) {
          this.load = () => {
            "use server";
            return tenantId;
          };
        }
      }`;

      expect(transform(source)?.code).toContain("() => [tenantId]");
    });

    it("does not capture a parameter shadowed by a catch binding", () => {
      const source = `export const makeAction = (message: string) => () => {
        "use server";
        try {
          throw new Error("local");
        } catch (message) {
          return message;
        }
      };`;

      expect(transform(source)?.code).toContain("() => []");
    });

    it("does not capture type-only names from TypeScript annotations", () => {
      const source = `type User = { id: string };
      export const action = (user: User) => {
        "use server";
        return user.id;
      };`;

      expect(transform(source)?.code).toContain("() => []");
    });

    it("captures component references used by server-function JSX", () => {
      const source = `export const makeAction = (Card: any, title: string) => () => {
        "use server";
        return <Card title={title} />;
      };`;

      expect(transform(source, resolve(root, "actions.tsx"))?.code).toContain(
        "() => [Card, title]",
      );
    });

    it("captures a class declared in an enclosing function", () => {
      const source = `export const makeAction = () => {
        class Formatter {}
        return () => {
          "use server";
          return Formatter;
        };
      };`;

      expect(transform(source)?.code).toContain("() => [Formatter]");
    });

    it("rejects reassignment of captured values inside destructuring patterns", () => {
      const source = `export const makeAction = (count: number) => (value: number) => {
        "use server";
        ({ count } = { count: value });
        return count;
      };`;

      expect(() => transform(source, undefined, "server")).toThrow(
        /Captured variable 'count' cannot be reassigned/,
      );
    });
    it("rejects anonymous default-exported server function declarations", () => {
      expect(() =>
        transform(
          `export default function () {
            "use server";
            return true;
          }`,
          undefined,
          "server",
        ),
      ).toThrow("Anonymous function declarations with a directive are not supported");
    });

    it("resolves named class-expression bindings inside and outside their class scope", () => {
      const source = `export const makeAction = () => {
        const Renderer = class Renderer {
          static self = Renderer;
        };

        return () => {
          "use server";
          return Renderer;
        };
      };`;

      const result = transform(source, undefined, "server");

      expect(result?.code).toContain("() => [Renderer]");
    });


    it("rejects nested server-function boundaries", () => {
      const source = `export const outer = () => {
        "use server";
        return function inner() {
          "use server";
          return true;
        };
      };`;

      expect(() => transform(source, undefined, "server")).toThrow(
        "Nested server boundaries are not supported yet.",
      );
    });

  });
});

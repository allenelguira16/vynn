import { describe, expect, it } from "vitest";
import { action } from "../src";

import * as core from "../src/index";
import * as client from "../src/client/index";
import * as reactivity from "../src/reactivity/index";
import * as render from "../src/render/index";
import * as server from "../src/server/index";
import * as serverFunctions from "../src/server-functions/server";

describe("public runtime entry points", () => {
  it("exposes the core framework API", () => {
    expect(core.$state).toBeTypeOf("function");
    expect(core.$computed).toBeTypeOf("function");
    expect(core.$store).toBeTypeOf("function");
    expect(core.$effect).toBeTypeOf("function");
    expect(core.Await).toBeTypeOf("function");
    expect(core.Catch).toBeTypeOf("function");
    expect(core.Portal).toBeTypeOf("function");
  });

  it("exposes the package subpath APIs", () => {
    expect(reactivity.$state).toBe(core.$state);
    expect(reactivity.$computed).toBe(core.$computed);
    expect(reactivity.action).toBe(core.action);
    expect(render.$template).toBeTypeOf("function");
    expect(render.$for).toBeTypeOf("function");
    expect(render.$insert).toBeTypeOf("function");
    expect(client.hydrateToDOM).toBeTypeOf("function");
    expect(client.renderToDOM).toBeTypeOf("function");
    expect(server.renderToServer).toBeTypeOf("function");
    expect(serverFunctions.createServerFunctionHandler).toBeTypeOf("function");
  });
  it("exports action from the package entry point", () => {
    expect(action).toBeTypeOf("function");
  });
});
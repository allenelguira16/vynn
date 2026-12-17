import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { resolveEntries, toAbsoluteSpecifier } from "../../../src/plugins/app/entries.ts";
import { CLIENT_ENTRY_ID } from "../../../src/plugins/app/shared.ts";

let root = "";

afterEach(() => {
  if (root) {
    rmSync(root, { recursive: true, force: true });
    root = "";
  }
});

function createProject(): string {
  root = mkdtempSync(join(process.cwd(), ".vynn-entries-"));
  return root;
}

function writeProjectFile(path: string, source = ""): string {
  const file = join(root, path);
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(file, source, "utf8");
  return file;
}

describe("resolveEntries", () => {
  it("uses a generated client entry and the first root component candidate", () => {
    const project = createProject();
    const app = writeProjectFile("src/App.tsx", "export default function App() {}");
    const document = writeProjectFile("src/_document.tsx", "export default function Document() {}");
    writeProjectFile("src/app.tsx", "export default function LowercaseApp() {}");

    expect(resolveEntries(project, false)).toEqual({
      appSpecifier: app.replace(/\\/g, "/"),
      documentSpecifier: document.replace(/\\/g, "/"),
      clientFile: null,
      serverFile: null,
      middlewareFile: null,
      clientInput: CLIENT_ENTRY_ID,
      clientIsGenerated: true,
      serverIsGenerated: false,
    });
  });

  it("prefers authored conventional client and server entries", () => {
    const project = createProject();
    const client = writeProjectFile("src/entry-client.tsx");
    const server = writeProjectFile("src/entry-server.ts");
    const middleware = writeProjectFile("src/middleware.ts");

    expect(resolveEntries(project, true)).toEqual({
      appSpecifier: null,
      documentSpecifier: null,
      clientFile: client,
      serverFile: server,
      middlewareFile: middleware,
      clientInput: client,
      clientIsGenerated: false,
      serverIsGenerated: false,
    });
  });

  it("keeps the document requirement when a client-only entry is authored", () => {
    const project = createProject();
    const client = writeProjectFile("src/entry-client.jsx");
    const document = writeProjectFile("src/_document.tsx");

    const entries = resolveEntries(project, false);

    expect(entries.appSpecifier).toBeNull();
    expect(entries.documentSpecifier).toBe(document.replace(/\\/g, "/"));
    expect(entries.clientFile).toBe(client);
    expect(entries.clientInput).toBe(client);
    expect(entries.clientIsGenerated).toBe(false);
  });

  it("requires the server-rendered document when a client-only entry is authored", () => {
    const project = createProject();
    writeProjectFile("src/entry-client.jsx");

    expect(() => resolveEntries(project, false)).toThrow(
      "Could not find the document component. Add src/_document.tsx",
    );
  });

  it("generates the server entry when SSR has an app but no authored server entry", () => {
    const project = createProject();
    const app = writeProjectFile("src/App.mts");
    const document = writeProjectFile("src/_document.tsx");

    const entries = resolveEntries(project, true);

    expect(entries.appSpecifier).toBe(app.replace(/\\/g, "/"));
    expect(entries.documentSpecifier).toBe(document.replace(/\\/g, "/"));
    expect(entries.clientIsGenerated).toBe(true);
    expect(entries.serverIsGenerated).toBe(true);
  });

  it("requires a static document when the plugin generates the app entry", () => {
    const project = createProject();
    writeProjectFile("src/App.tsx");

    expect(() => resolveEntries(project, false)).toThrow(
      "Could not find the document component. Add src/_document.tsx",
    );
  });
  it("requires a root component when an SSR server entry is missing", () => {
    const project = createProject();
    writeProjectFile("src/entry-client.tsx");

    expect(() => resolveEntries(project, true)).toThrow(
      "Could not find the root component",
    );
  });

  it("reports a missing application entry when no conventional files exist", () => {
    const project = createProject();

    expect(() => resolveEntries(project, false)).toThrow(
      "Could not find the root component",
    );
  });
});

describe("toAbsoluteSpecifier", () => {
  it("normalizes Windows separators for module specifiers", () => {
    expect(toAbsoluteSpecifier("C:\\project\\src\\App.tsx")).toBe(
      "C:/project/src/App.tsx",
    );
  });
});

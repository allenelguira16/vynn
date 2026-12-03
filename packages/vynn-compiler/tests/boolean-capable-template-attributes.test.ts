import { describe, expect, it } from "vitest";

import { transformVynnOxc } from "../src/index.ts";

describe("boolean-capable HTML template attributes", () => {
  it("preserves string-valued variants while normalizing boolean values", () => {
    const code = transformVynnOxc(
      `function Page() {
        return <>
          <a download="report.pdf" />
          <input capture="environment" />
          <div hidden="until-found" />
          <input alpha={false} />
          <iframe credentialless={true} />
        </>;
      }`,
      "boolean-capable-template-attributes.tsx",
    );

    // The markup is embedded in a JavaScript string literal, so its quotes are escaped.
    expect(code).toContain(String.raw`download=\"report.pdf\"`);
    expect(code).toContain(String.raw`capture=\"environment\"`);
    expect(code).toContain(String.raw`hidden=\"until-found\"`);
    expect(code).not.toContain("alpha");
    expect(code).toContain(String.raw`credentialless=\"\"`);
  });

  it("keeps iframe fallback content out of serialized templates", () => {
    const code = transformVynnOxc(
      `function Page() {
        return <iframe><p>Fallback content</p></iframe>;
      }`,
      "iframe-fallback-content.tsx",
    );

    expect(code).toContain("_$template");
    expect(code).not.toContain("<iframe><p>Fallback content</p></iframe>");
  });
});

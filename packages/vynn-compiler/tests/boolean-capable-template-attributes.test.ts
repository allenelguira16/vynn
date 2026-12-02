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

    expect(code).toContain('download="report.pdf"');
    expect(code).toContain('capture="environment"');
    expect(code).toContain('hidden="until-found"');
    expect(code).not.toContain("alpha");
    expect(code).toContain('credentialless=""');
  });
});

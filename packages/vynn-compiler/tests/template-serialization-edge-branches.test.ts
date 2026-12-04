import { describe, expect, it } from "vitest";

import { transformVynnOxc } from "../src/index.ts";

describe("template serialization edge branches", () => {
  it("merges adjacent literal expression text nodes into one static text node", () => {
    const code = transformVynnOxc(
      `function Page() {
        return <p>{"left"}{"right"}</p>;
      }`,
      "adjacent-literal-text.tsx",
    );

    expect(code).toContain("<p>leftright</p>");
    expect(code).toContain("_$staticTemplate");
    expect(code).not.toContain("_$insert");
  });

  it("serializes empty iframes but falls back for iframe fallback content", () => {
    const empty = transformVynnOxc(
      `function Page() {
        return <iframe title="Empty frame" />;
      }`,
      "empty-iframe.tsx",
    );
    const fallback = transformVynnOxc(
      `function Page() {
        return <iframe title="Frame"><p>Fallback</p></iframe>;
      }`,
      "iframe-fallback-content.tsx",
    );

    expect(empty).toContain("_$staticTemplate");
    expect(empty).toContain(String.raw`title=\"Empty frame\"`);
    expect(fallback).toContain("_$template");
    expect(fallback).toContain("Fallback");
  });

  it("collects nested formatting-tag and fragment text in a head title group", () => {
    const code = transformVynnOxc(
      `function Document(props) {
        return <>
          <head>
            <title>Start <strong>formatted</strong> <>middle <em>{props.suffix}</em></></title>
          </head>
          <main>Document</main>
        </>;
      }`,
      "nested-head-title-text.tsx",
    );

    expect(code).toContain("_$registerHeadGroup");
    expect(code).toContain("get children()");
    expect(code).toContain('"Start "');
    expect(code).toContain('"formatted"');
    expect(code).toContain('"middle "');
    expect(code).toContain("props.suffix");
  });

  it("continues table row grouping after a row run and serializes a table footer", () => {
    const code = transformVynnOxc(
      `function Page() {
        return (
          <table>
            <tr><td>One</td></tr>
            <tr><td>Two</td></tr>
            <tfoot><tr><td>Total</td></tr></tfoot>
          </table>
        );
      }`,
      "table-footer-after-rows.tsx",
    );

    expect(code).toContain("_$staticTemplate");
    expect(code).toContain("<tbody><tr><td>One</td></tr><tr><td>Two</td></tr></tbody>");
    expect(code).toContain("<tfoot><tr><td>Total</td></tr></tfoot>");
  });
});

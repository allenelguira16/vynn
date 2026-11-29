import { describe, expect, it } from "vitest";

import {
  getHeadCollectionIdentity,
  getHeadIdentity,
  getHeadWinners,
  getReplacedHeadCollections,
  type HeadContext,
  type HeadEntry,
  type HeadGroup,
} from "../../src/context/head-context";

function entry(
  tag: HeadEntry["tag"],
  identity: string,
  order: number,
  options: Partial<HeadEntry> = {},
): HeadEntry {
  return {
    tag,
    identity,
    order,
    attributes: {},
    children: "",
    ...options,
  };
}

function context(entries: HeadEntry[], groups: HeadGroup[] = []): HeadContext {
  return {
    entries,
    groups,
    activeElements: new Map(),
    preserveInitialDocument: false,
    candidates: new Map<HeadEntry["tag"], HTMLElement[]>([
      ["title", []],
      ["meta", []],
      ["link", []],
    ]),
    fallbackTemplate: null,
    initialNodes: [],
    nextOrder: entries.length,
    listeners: new Set(),
  };
}

describe("context/head-context.ts", () => {
  it("builds stable identities for title, meta, and link declarations", () => {
    expect(getHeadIdentity("title", () => null, 99)).toBe("title");
    expect(getHeadIdentity("meta", name => name === "charset" ? "utf-8" : null, 0))
      .toBe("meta:charset");
    expect(getHeadIdentity("meta", name => name === "name" ? "AUTHOR" : null, 0))
      .toBe("meta:name:author");
    expect(getHeadIdentity("meta", name => name === "property" ? "OG:TITLE" : null, 0))
      .toBe("meta:property:og:title");
    expect(getHeadIdentity("meta", name => name === "http-equiv" ? "refresh" : null, 0))
      .toBe("meta:http-equiv:refresh");
    expect(getHeadIdentity("meta", () => null, 3)).toBe("head:3");
    expect(getHeadIdentity("link", name => name === "rel" ? "CANONICAL" : null, 0))
      .toBe("link:canonical");
    expect(getHeadIdentity("link", name => name === "rel" ? "preload" : name === "href" ? "/app.js" : null, 0))
      .toBe("link:preload:/app.js");
  });

  it("recognizes ordered Open Graph image, video, audio, and locale collections", () => {
    expect(getHeadCollectionIdentity("title", () => "og:image")).toBeUndefined();
    expect(getHeadCollectionIdentity("meta", () => null)).toBeUndefined();

    expect(getHeadCollectionIdentity("meta", name => name === "property" ? "og:image" : null))
      .toEqual({ key: "meta:property:og:image", root: true });
    expect(getHeadCollectionIdentity("meta", name => name === "property" ? "og:image:url" : null))
      .toEqual({ key: "meta:property:og:image", root: true });
    expect(getHeadCollectionIdentity("meta", name => name === "property" ? "og:image:secure_url" : null))
      .toEqual({ key: "meta:property:og:image", root: false });
    expect(getHeadCollectionIdentity("meta", name => name === "property" ? "og:video:width" : null))
      .toEqual({ key: "meta:property:og:video", root: false });
    expect(getHeadCollectionIdentity("meta", name => name === "property" ? "og:audio" : null))
      .toEqual({ key: "meta:property:og:audio", root: true });
    expect(getHeadCollectionIdentity("meta", name => name === "property" ? "og:locale:alternate" : null))
      .toEqual({ key: "meta:property:og:locale:alternate", root: true });
    expect(getHeadCollectionIdentity("meta", name => name === "property" ? "og:description" : null))
      .toBeUndefined();
  });

  it("returns the last ordinary declaration for a repeated singleton", () => {
    const first = entry("title", "title", 0);
    const second = entry("title", "title", 1);
    const image = entry("meta", "image:1", 2, { collection: "meta:property:og:image" });
    const imageDetails = entry("meta", "image:2", 3, { collection: "meta:property:og:image" });
    const winners = getHeadWinners(context([first, second, image, imageDetails]));

    expect(winners).toEqual([second, image, imageDetails]);
  });

  it("allows declarations after a group to override that group's entry", () => {
    const group: HeadGroup = { order: 2, entries: [], initializing: false };
    const shell = entry("title", "title", 0);
    const route = entry("title", "title", 2, { group });
    group.entries.push(route);

    const afterRoute = entry("title", "title", 3);
    const winners = getHeadWinners(context([shell, route, afterRoute], [group]));

    expect(winners).toEqual([afterRoute]);
  });

  it("uses the latest nested group for singleton and collection replacement", () => {
    const firstGroup: HeadGroup = { order: 2, entries: [], initializing: false };
    const secondGroup: HeadGroup = { order: 4, entries: [], initializing: false };

    const shellTitle = entry("title", "title", 0);
    const firstTitle = entry("title", "title", 2, { group: firstGroup });
    const secondTitle = entry("title", "title", 4, { group: secondGroup });
    firstGroup.entries.push(firstTitle);
    secondGroup.entries.push(secondTitle);

    const shellImage = entry("meta", "image:shell", 1, { collection: "images" });
    const groupImage = entry("meta", "image:group", 4, {
      collection: "images",
      collectionRoot: true,
      group: secondGroup,
    });
    firstGroup.entries.push(entry("meta", "image:first-group", 2, {
      collection: "images",
      collectionRoot: true,
      group: firstGroup,
    }));
    secondGroup.entries.push(groupImage);

    const winners = getHeadWinners(context(
      [shellTitle, shellImage, firstTitle, secondTitle, groupImage],
      [firstGroup, secondGroup],
    ));

    expect(winners).toEqual([secondTitle, groupImage]);
  });

  it("reports only groups that replace collection roots", () => {
    const group: HeadGroup = { order: 1, entries: [], initializing: false };
    const root = entry("meta", "root", 1, {
      collection: "images",
      collectionRoot: true,
      group,
    });
    const detail = entry("meta", "detail", 2, {
      collection: "images",
      collectionRoot: false,
      group,
    });
    group.entries.push(detail, root);

    expect(getReplacedHeadCollections(context([root, detail], [group])))
      .toEqual(new Set(["images"]));

    const detailGroup: HeadGroup = { order: 1, entries: [detail], initializing: false };
    expect(getReplacedHeadCollections(context([detail], [detailGroup]))).toEqual(new Set());
  });
});

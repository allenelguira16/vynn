import { describe, expect, it } from "vitest";

import type {
  HeadContext,
  HeadEntry,
  HeadGroup,
} from "../../src/context/head-context";
import { renderSsrHead } from "../../src/server/head";

const imageCollection = "meta:property:og:image";

function createHeadContext(
  entries: HeadEntry[],
  groups: HeadGroup[] = [],
): HeadContext {
  return {
    entries,
    groups,
    activeElements: new Map(),
    preserveInitialDocument: false,
    candidates: new Map(),
    fallbackTemplate: null,
    initialNodes: [],
    nextOrder: entries.length,
    listeners: new Set(),
  };
}

function createImageEntry(
  property: string,
  content: string,
  order: number,
  options: { group?: HeadGroup; root?: boolean } = {},
): HeadEntry {
  return {
    tag: "meta",
    attributes: { property, content },
    children: "",
    identity: "meta:property:" + property + ":" + order,
    order,
    collection: imageCollection,
    collectionRoot: options.root ?? false,
    ...(options.group ? { group: options.group } : {}),
  };
}

function createCollectionEntry(
  collection: "og:video" | "og:audio" | "og:locale:alternate",
  property: string,
  content: string,
  order: number,
  options: { group?: HeadGroup; root?: boolean } = {},
): HeadEntry {
  return {
    tag: "meta",
    attributes: { property, content },
    children: "",
    identity: "meta:property:" + property + ":" + order,
    order,
    collection: "meta:property:" + collection,
    collectionRoot: options.root ?? property === collection,
    ...(options.group ? { group: options.group } : {}),
  };
}

describe("server/head.ts Open Graph collections", () => {
  it("keeps ordered image properties and their structured metadata", () => {
    const entries = [
      createImageEntry("og:image", "/first.jpg", 0, { root: true }),
      createImageEntry("og:image:width", "1200", 1),
      createImageEntry("og:image:alt", "First image", 2),
      createImageEntry("og:image", "/second.jpg", 3, { root: true }),
    ];

    const html = renderSsrHead(createHeadContext(entries));

    expect(html.match(/<meta/g)).toHaveLength(4);
    expect(html.indexOf('content="/first.jpg"')).toBeLessThan(
      html.indexOf('content="1200"'),
    );
    expect(html).toContain('property="og:image:alt" content="First image"');
    expect(html).toContain('content="/second.jpg"');
  });

  it("replaces inherited image entries when a nested head group declares the collection", () => {
    const group: HeadGroup = {
      order: 2,
      entries: [],
      initializing: false,
    };
    const shellEntries = [
      createImageEntry("og:image", "/shell.jpg", 0, { root: true }),
      createImageEntry("og:image:width", "1200", 1),
    ];
    const routeEntries = [
      createImageEntry("og:image", "/route.jpg", 3, { group, root: true }),
      createImageEntry("og:image:alt", "Route image", 4, { group }),
    ];

    group.entries.push(...routeEntries);

    const html = renderSsrHead(
      createHeadContext([...shellEntries, ...routeEntries], [group]),
    );

    expect(html).not.toContain("/shell.jpg");
    expect(html).not.toContain('content="1200"');
    expect(html).toContain('content="/route.jpg"');
    expect(html).toContain('content="Route image"');
    expect(html).toContain('data-vynn-head-replace="meta:property:og:image"');
  });

  it("keeps video, audio, and alternate-locale collection entries in declaration order", () => {
    const entries = [
      createCollectionEntry("og:video", "og:video", "/video.mp4", 0),
      createCollectionEntry("og:video", "og:video:width", "1280", 1),
      createCollectionEntry("og:audio", "og:audio", "/audio.mp3", 2),
      createCollectionEntry("og:audio", "og:audio:secure_url", "/secure-audio.mp3", 3),
      createCollectionEntry("og:locale:alternate", "og:locale:alternate", "fr_FR", 4),
      createCollectionEntry("og:locale:alternate", "og:locale:alternate", "ja_JP", 5),
    ];

    const html = renderSsrHead(createHeadContext(entries));

    expect(html.match(/<meta/g)).toHaveLength(6);
    expect(html.indexOf('content="/video.mp4"')).toBeLessThan(
      html.indexOf('content="1280"'),
    );
    expect(html).toContain('property="og:audio:secure_url" content="/secure-audio.mp3"');
    expect(html).toContain('property="og:locale:alternate" content="fr_FR"');
    expect(html).toContain('property="og:locale:alternate" content="ja_JP"');
  });

  it("replaces inherited video and audio collections from a nested head group", () => {
    const group: HeadGroup = {
      order: 2,
      entries: [],
      initializing: false,
    };

    const shellEntries = [
      createCollectionEntry("og:video", "og:video", "/shell.mp4", 0),
      createCollectionEntry("og:video", "og:video:width", "1920", 1),
      createCollectionEntry("og:audio", "og:audio", "/shell.mp3", 2),
    ];
    const routeEntries = [
      createCollectionEntry("og:video", "og:video", "/route.mp4", 3, { group }),
      createCollectionEntry("og:video", "og:video:height", "720", 4, { group }),
      createCollectionEntry("og:audio", "og:audio", "/route.mp3", 5, { group }),
    ];

    group.entries.push(...routeEntries);

    const html = renderSsrHead(
      createHeadContext([...shellEntries, ...routeEntries], [group]),
    );

    expect(html).not.toContain("/shell.mp4");
    expect(html).not.toContain('content="1920"');
    expect(html).not.toContain("/shell.mp3");
    expect(html).toContain('content="/route.mp4"');
    expect(html).toContain('content="720"');
    expect(html).toContain('content="/route.mp3"');
    expect(html).toContain('data-vynn-head-replace="meta:property:og:video"');
    expect(html).toContain('data-vynn-head-replace="meta:property:og:audio"');
  });
});

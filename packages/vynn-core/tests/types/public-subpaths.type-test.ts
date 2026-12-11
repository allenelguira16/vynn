import type { JSX as RuntimeJSX } from "vynn/jsx-runtime";
import { $attr, $for, $renderMemo, $on, $spread } from "vynn/render";
import { hydrateToDOM, renderToDOM } from "vynn/client";
import {
  createServerFunctionHandler,
  renderToServer,
  type SsrRenderResult,
} from "vynn/server";
import { createListener } from "vynn/server/node";
import { createServerReference } from "vynn/server-functions/client";
import {
  createServerReference as createServerReferenceOnServer,
  type ServerFunctionResolver,
} from "vynn/server-functions/server";

export type JSXRuntimeEntryContract = RuntimeJSX.Element;

export type ServerHtmlResultContract = SsrRenderResult<string>;

export type ServerStreamResultContract = SsrRenderResult<
  ReadableStream<Uint8Array>
>;

export type ServerResolverContract = ServerFunctionResolver;

void [
  $attr,
  $for,
  $renderMemo,
  $on,
  $spread,
  hydrateToDOM,
  renderToDOM,
  createServerFunctionHandler,
  renderToServer,
  createListener,
  createServerReference,
  createServerReferenceOnServer,
];

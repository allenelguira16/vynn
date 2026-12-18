import type { JSX as RuntimeJSX } from "vynn/jsx-runtime";
import { $attr, $for, $on, $spread } from "@vynn/render";

export type JSXRuntimeEntryContract = RuntimeJSX.Element;

void [$attr, $for, $on, $spread];

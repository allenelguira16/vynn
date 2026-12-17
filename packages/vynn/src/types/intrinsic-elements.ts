import {
  HTMLAnchorAttributes,
  HTMLAreaAttributes,
  HTMLAttributes,
  HTMLAudioAttributes,
  HTMLBaseAttributes,
  HTMLBlockquoteAttributes,
  HTMLButtonAttributes,
  HTMLCanvasAttributes,
  HTMLColAttributes,
  HTMLColgroupAttributes,
  HTMLDataAttributes,
  HTMLDelAttributes,
  HTMLDetailsAttributes,
  HTMLDialogAttributes,
  HTMLEmbedAttributes,
  HTMLFieldsetAttributes,
  HTMLFormAttributes,
  HTMLIframeAttributes,
  HTMLImgAttributes,
  HTMLInputAttributes,
  HTMLInsAttributes,
  HTMLLabelAttributes,
  HTMLLegendAttributes,
  HTMLLinkAttributes,
  HTMLListItemAttributes,
  HTMLMapAttributes,
  HTMLMetaAttributes,
  HTMLMeterAttributes,
  HTMLObjectAttributes,
  HTMLOListAttributes,
  HTMLOptgroupAttributes,
  HTMLOptionAttributes,
  HTMLOutputAttributes,
  HTMLParamAttributes,
  HTMLProgressAttributes,
  HTMLScriptAttributes,
  HTMLSelectAttributes,
  HTMLSelectedContentAttributes,
  HTMLSlotAttributes,
  HTMLSourceAttributes,
  HTMLStyleAttributes,
  HTMLSummaryAttributes,
  HTMLTableAttributes,
  HTMLTdAttributes,
  HTMLTemplateAttributes,
  HTMLTextAreaAttributes,
  HTMLThAttributes,
  HTMLTimeAttributes,
  HTMLTrackAttributes,
  HTMLVideoAttributes,
  HTMLVoidAttributes,
} from "./dom-attributes";
import { SVGAttributes } from "./svg-attributes";

export interface JSXIntrinsicElements {
  a: HTMLAnchorAttributes<HTMLAnchorElement>;
  abbr: HTMLAttributes<HTMLElement>;
  address: HTMLAttributes<HTMLElement>;
  area: HTMLAreaAttributes<HTMLAreaElement>;
  article: HTMLAttributes<HTMLElement>;
  aside: HTMLAttributes<HTMLElement>;
  audio: HTMLAudioAttributes<HTMLAudioElement>;
  b: HTMLAttributes<HTMLElement>;
  base: HTMLBaseAttributes<HTMLBaseElement>;
  bdi: HTMLAttributes<HTMLElement>;
  bdo: HTMLAttributes<HTMLElement>;
  big: HTMLAttributes<HTMLElement>;
  blockquote: HTMLBlockquoteAttributes<HTMLQuoteElement>;
  body: HTMLAttributes<HTMLBodyElement>;
  br: HTMLVoidAttributes<HTMLBRElement>;
  button: HTMLButtonAttributes<HTMLButtonElement>;
  canvas: HTMLCanvasAttributes<HTMLCanvasElement>;
  caption: HTMLAttributes<HTMLElement>;
  cite: HTMLAttributes<HTMLElement>;
  code: HTMLAttributes<HTMLElement>;
  col: HTMLColAttributes<HTMLTableColElement>;
  colgroup: HTMLColgroupAttributes<HTMLTableColElement>;
  data: HTMLDataAttributes<HTMLDataElement>;
  datalist: HTMLAttributes<HTMLDataListElement>;
  dd: HTMLAttributes<HTMLElement>;
  del: HTMLDelAttributes<HTMLModElement>;
  details: HTMLDetailsAttributes<HTMLDetailsElement>;
  dfn: HTMLAttributes<HTMLElement>;
  dialog: HTMLDialogAttributes<HTMLDialogElement>;
  div: HTMLAttributes<HTMLDivElement>;
  dl: HTMLAttributes<HTMLDListElement>;
  dt: HTMLAttributes<HTMLElement>;
  em: HTMLAttributes<HTMLElement>;
  embed: HTMLEmbedAttributes<HTMLEmbedElement>;
  fieldset: HTMLFieldsetAttributes<HTMLFieldSetElement>;
  figcaption: HTMLAttributes<HTMLElement>;
  figure: HTMLAttributes<HTMLElement>;
  footer: HTMLAttributes<HTMLElement>;
  form: HTMLFormAttributes<HTMLFormElement>;
  h1: HTMLAttributes<HTMLHeadingElement>;
  h2: HTMLAttributes<HTMLHeadingElement>;
  h3: HTMLAttributes<HTMLHeadingElement>;
  h4: HTMLAttributes<HTMLHeadingElement>;
  h5: HTMLAttributes<HTMLHeadingElement>;
  h6: HTMLAttributes<HTMLHeadingElement>;
  head: HTMLAttributes<HTMLHeadElement>;
  header: HTMLAttributes<HTMLElement>;
  hgroup: HTMLAttributes<HTMLElement>;
  hr: HTMLVoidAttributes<HTMLHRElement>;
  html: HTMLAttributes<HTMLHtmlElement>;
  i: HTMLAttributes<HTMLElement>;
  iframe: HTMLIframeAttributes<HTMLIFrameElement>;
  img: HTMLImgAttributes<HTMLImageElement>;
  input: HTMLInputAttributes<HTMLInputElement>;
  ins: HTMLInsAttributes<HTMLModElement>;
  kbd: HTMLAttributes<HTMLElement>;
  // keygen: HTMLAttributes<HTMLElement>;
  label: HTMLLabelAttributes<HTMLLabelElement>;
  legend: HTMLLegendAttributes<HTMLLegendElement>;
  li: HTMLListItemAttributes<HTMLLIElement>;
  link: HTMLLinkAttributes<HTMLLinkElement>;
  main: HTMLAttributes<HTMLElement>;
  nav: HTMLAttributes<HTMLElement>;
  map: HTMLMapAttributes<HTMLMapElement>;
  mark: HTMLAttributes<HTMLElement>;
  menu: HTMLAttributes<HTMLElement>;
  // menuitem: HTMLAttributes<HTMLElement>;
  meta: HTMLMetaAttributes<HTMLMetaElement>;
  meter: HTMLMeterAttributes<HTMLMeterElement>;
  noscript: HTMLAttributes<HTMLElement>;
  object: HTMLObjectAttributes<HTMLObjectElement>;
  ol: HTMLOListAttributes<HTMLOListElement>;
  optgroup: HTMLOptgroupAttributes<HTMLOptGroupElement>;
  option: HTMLOptionAttributes<HTMLOptionElement>;
  output: HTMLOutputAttributes<HTMLOutputElement>;
  p: HTMLAttributes<HTMLParagraphElement>;
  param: HTMLParamAttributes<HTMLParamElement>;
  picture: HTMLAttributes<HTMLElement>;
  pre: HTMLAttributes<HTMLPreElement>;
  progress: HTMLProgressAttributes<HTMLProgressElement>;
  q: HTMLBlockquoteAttributes<HTMLQuoteElement>;
  rp: HTMLAttributes<HTMLElement>;
  rt: HTMLAttributes<HTMLElement>;
  ruby: HTMLAttributes<HTMLElement>;
  s: HTMLAttributes<HTMLElement>;
  samp: HTMLAttributes<HTMLElement>;
  search: HTMLAttributes<HTMLElement>;
  slot: HTMLSlotAttributes<HTMLSlotElement>;
  script: HTMLScriptAttributes<HTMLScriptElement>;
  section: HTMLAttributes<HTMLElement>;
  select: HTMLSelectAttributes<HTMLSelectElement>;
  selectedcontent: HTMLSelectedContentAttributes<HTMLElement>;
  small: HTMLAttributes<HTMLElement>;
  source: HTMLSourceAttributes<HTMLSourceElement>;
  span: HTMLAttributes<HTMLSpanElement>;
  strong: HTMLAttributes<HTMLElement>;
  style: HTMLStyleAttributes<HTMLStyleElement>;
  sub: HTMLAttributes<HTMLElement>;
  summary: HTMLSummaryAttributes<HTMLElement>;
  sup: HTMLAttributes<HTMLElement>;
  table: HTMLTableAttributes<HTMLTableElement>;
  template: HTMLTemplateAttributes<HTMLTemplateElement>;
  tbody: HTMLAttributes<HTMLTableSectionElement>;
  td: HTMLTdAttributes<HTMLTableDataCellElement>;
  textarea: HTMLTextAreaAttributes<HTMLTextAreaElement>;
  tfoot: HTMLAttributes<HTMLTableSectionElement>;
  th: HTMLThAttributes<HTMLTableHeaderCellElement>;
  thead: HTMLAttributes<HTMLTableSectionElement>;
  time: HTMLTimeAttributes<HTMLTimeElement>;
  tr: HTMLAttributes<HTMLTableRowElement>;
  track: HTMLTrackAttributes<HTMLTrackElement>;
  u: HTMLAttributes<HTMLElement>;
  ul: HTMLAttributes<HTMLUListElement>;
  var: HTMLAttributes<HTMLElement>;
  video: HTMLVideoAttributes<HTMLVideoElement>;
  wbr: HTMLVoidAttributes<HTMLElement>;

  // SVG Elements
  svg: SVGAttributes<SVGSVGElement>;
  animate: SVGAttributes<SVGAnimateElement>;
  animateMotion: SVGAttributes<SVGAnimateMotionElement>;
  animateTransform: SVGAttributes<SVGAnimateTransformElement>;
  circle: SVGAttributes<SVGCircleElement>;
  clipPath: SVGAttributes<SVGClipPathElement>;
  defs: SVGAttributes<SVGDefsElement>;
  desc: SVGAttributes<SVGDescElement>;
  ellipse: SVGAttributes<SVGEllipseElement>;
  feBlend: SVGAttributes<SVGFEBlendElement>;
  feColorMatrix: SVGAttributes<SVGFEColorMatrixElement>;
  feComponentTransfer: SVGAttributes<SVGFEComponentTransferElement>;
  feComposite: SVGAttributes<SVGFECompositeElement>;
  feConvolveMatrix: SVGAttributes<SVGFEConvolveMatrixElement>;
  feDiffuseLighting: SVGAttributes<SVGFEDiffuseLightingElement>;
  feDisplacementMap: SVGAttributes<SVGFEDisplacementMapElement>;
  feDistantLight: SVGAttributes<SVGFEDistantLightElement>;
  feDropShadow: SVGAttributes<SVGFEDropShadowElement>;
  feFlood: SVGAttributes<SVGFEFloodElement>;
  feFuncA: SVGAttributes<SVGFEFuncAElement>;
  feFuncB: SVGAttributes<SVGFEFuncBElement>;
  feFuncG: SVGAttributes<SVGFEFuncGElement>;
  feFuncR: SVGAttributes<SVGFEFuncRElement>;
  feGaussianBlur: SVGAttributes<SVGFEGaussianBlurElement>;
  feImage: SVGAttributes<SVGFEImageElement>;
  feMerge: SVGAttributes<SVGFEMergeElement>;
  feMergeNode: SVGAttributes<SVGFEMergeNodeElement>;
  feMorphology: SVGAttributes<SVGFEMorphologyElement>;
  feOffset: SVGAttributes<SVGFEOffsetElement>;
  fePointLight: SVGAttributes<SVGFEPointLightElement>;
  feSpecularLighting: SVGAttributes<SVGFESpecularLightingElement>;
  feSpotLight: SVGAttributes<SVGFESpotLightElement>;
  feTile: SVGAttributes<SVGFETileElement>;
  feTurbulence: SVGAttributes<SVGFETurbulenceElement>;
  filter: SVGAttributes<SVGFilterElement>;
  foreignObject: SVGAttributes<SVGForeignObjectElement>;
  g: SVGAttributes<SVGGElement>;
  image: SVGAttributes<SVGImageElement>;
  line: SVGAttributes<SVGLineElement>;
  linearGradient: SVGAttributes<SVGLinearGradientElement>;
  marker: SVGAttributes<SVGMarkerElement>;
  mask: SVGAttributes<SVGMaskElement>;
  metadata: SVGAttributes<SVGMetadataElement>;
  mpath: SVGAttributes<SVGElement>;
  path: SVGAttributes<SVGPathElement>;
  pattern: SVGAttributes<SVGPatternElement>;
  polygon: SVGAttributes<SVGPolygonElement>;
  polyline: SVGAttributes<SVGPolylineElement>;
  radialGradient: SVGAttributes<SVGRadialGradientElement>;
  rect: SVGAttributes<SVGRectElement>;
  set: SVGAttributes<SVGSetElement>;
  stop: SVGAttributes<SVGStopElement>;
  symbol: SVGAttributes<SVGSymbolElement>;
  text: SVGAttributes<SVGTextElement>;
  textPath: SVGAttributes<SVGTextPathElement>;
  tspan: SVGAttributes<SVGTSpanElement>;
  use: SVGAttributes<SVGUseElement>;
  view: SVGAttributes<SVGViewElement>;

  title: HTMLAttributes<HTMLTitleElement> & SVGAttributes<SVGTitleElement>;

  [elemName: string]: Record<string, unknown> & { key?: string | number };
}

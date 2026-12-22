import { serializeAttributeValue } from "./serialize.js";

export const PORTAL_BOOTSTRAP_MARKER = "<!--vynn:portal-bootstrap-->";
export const PORTAL_COMPLETE_MARKER = "<template data-vynn-portal-complete></template>";

export function renderPortalBootstrap(nonce?: string): string {
  const source = `(() => {
    const doc = document;
    const bootstrapScript = doc.currentScript;
    if (!doc || typeof MutationObserver === "undefined") return;
    const portalSelector = "template[data-vynn-portal]";
    const completeSelector = "template[data-vynn-portal-complete]";

    function collect(container, output) {
      for (const template of container.querySelectorAll("template")) {
        if (template.matches(portalSelector)) output.push(template);
        collect(template.content, output);
      }
      return output;
    }

    function flush() {
      let pending = false;
      for (const template of collect(doc, [])) {
        const id = template.getAttribute("data-vynn-portal");
        if (!id) continue;
        let target = null;
        for (const candidate of doc.querySelectorAll("[data-vynn-portal-target]")) {
          if (candidate.getAttribute("data-vynn-portal-target") === id) {
            target = candidate;
            break;
          }
        }
        if (!target) {
          pending = true;
          continue;
        }
        target.appendChild(template.content);
        template.remove();
      }

      const complete = doc.querySelector(completeSelector);
      if (complete && !pending && collect(doc, []).length === 0) {
        complete.remove();
        bootstrapScript?.remove();
        observer.disconnect();
      }
    }

    const observer = new MutationObserver(flush);
    if (doc.documentElement) {
      observer.observe(doc.documentElement, { childList: true, subtree: true });
    }
    flush();
  })();`;
  return "<script data-vynn-portal-bootstrap" +
    serializeAttributeValue("nonce", nonce) + ">" + source + "</script>";
}

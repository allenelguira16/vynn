import { $state } from "@vynn-new/reactivity";
import { Link } from "@vynn-new/router";
import { saveAboutMessage } from "./about-action";

export default function AboutPage() {
  const serverFunctionResult = $state("Not called yet");

  return (
    <>
      <h2 id="route-heading">About the VRE2 router</h2>
      <p class="route-intro">
        This page is loaded through <code>lazy()</code>. The server preloads the route module
        before streaming its HTML, while the browser can load it during client navigation.
      </p>
      <ul class="feature-list">
        <li>Nested route layouts and route outlets.</li>
        <li>Request-aware SSR for direct deep links.</li>
        <li>Reactive route parameters and query values.</li>
        <li>Client-side navigation with browser history.</li>
      </ul>
      <button
        id="call-about-server-function"
        type="button"
        onClick={async () => {
          serverFunctionResult.value = await saveAboutMessage("hello from the lazy route");
        }}
      >
        Call lazy-route server function
      </button>
      <p id="about-server-function-result" aria-live="polite">{serverFunctionResult.value}</p>
      <Link href="/users/42?tab=activity">Continue to user 42</Link>
    </>
  );
}

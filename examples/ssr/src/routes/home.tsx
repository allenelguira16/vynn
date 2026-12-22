import { $state } from "@vynn-new/reactivity";
import { Await } from "@vynn-next/render";
import { Link } from "@vynn-new/router";
import { saveMessage } from "../actions";

export default function HomePage() {
  const refresh = $state(0);
  const serverFunctionResult = $state("Not called yet");
  const count = $state(async () => {
    refresh.value;
    await new Promise(resolve => setTimeout(resolve, 1000));
    return 0;
  });
  const count2 = $state(async () => {
    refresh.value;
    // Keep the nested boundary pending after the outer one so the stream
    // still exercises independent nested patches and hydration.
    await new Promise(resolve => setTimeout(resolve, 1500));
    return 2;
  });

  return (
    <>
      <h2 id="route-heading">HTML first. JavaScript after.</h2>
      <p class="route-intro">
        This page keeps the original streaming SSR example: nested async boundaries,
        interactive state, and a server-function request all hydrate in place.
      </p>

      <section class="counter" aria-label="Hydration example">
        <div>
          <p class="counter-label">Interactive counter</p>
          <div class="counter-value" id="count">
            <Await fallback="Count: -">
              <div>Count: {count.value}</div>
              <Await fallback="Count2: -">
                <div>Count2: {count2.value}</div>
              </Await>
            </Await>
          </div>
        </div>
        <div class="counter-actions">
          <button id="increment" type="button" onClick={() => { count.value += 1; }}>
            Increment
          </button>
          <button id="refresh" type="button" onClick={() => { refresh.value += 1; }}>
            Refresh
          </button>
          <button
            id="call-server-function"
            type="button"
            onClick={async () => {
              serverFunctionResult.value = await saveMessage("hello from VRE2");
            }}
          >
            Call server function
          </button>
        </div>
        <p id="server-function-result" aria-live="polite">{serverFunctionResult.value}</p>
      </section>

      <div class="route-links">
        <Link href="/about">Open the lazy About route</Link>
        <Link href="/users/42?tab=activity">Open user 42</Link>
      </div>
    </>
  );
}

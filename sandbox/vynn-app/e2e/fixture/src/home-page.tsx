import { $state, Await } from "vynn";
import { navigate } from "vynn-router";

import { inspectRequest } from "./functions";

export default function HomePage() {
  const count = $state(0);
  const singleResult = $state("not-called");
  const concurrentResult = $state("not-called");
  const message = $state(async () => {
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 600);
    });

    return "streamed: ready";
  });

  const invokeSingle = async () => {
    const result = await inspectRequest("single");
    singleResult.value = result.id + ":" + result.localId;
  };

  const invokeConcurrent = async () => {
    const [slow, fast] = await Promise.all([
      inspectRequest("slow"),
      inspectRequest("fast"),
    ]);
    concurrentResult.value =
      slow.id + ":" + slow.localId + "|" + fast.id + ":" + fast.localId;
  };

  return (
    <main>
      <h1 data-testid="home-heading">Vynn production E2E</h1>

      <section>
        <p>Count: <span data-testid="counter-value">{count.value}</span></p>
        <button data-testid="increment" type="button" onClick={() => count.value++}>
          Increment
        </button>
        <button
          data-testid="open-params"
          type="button"
          onClick={() => navigate("/params/42?source=e2e")}
        >
          Open params
        </button>
      </section>

      <section>
        <button data-testid="invoke-server-function" type="button" onClick={invokeSingle}>
          Invoke server function
        </button>
        <output data-testid="single-result">{singleResult.value}</output>

        <button data-testid="invoke-concurrent" type="button" onClick={invokeConcurrent}>
          Invoke concurrent server functions
        </button>
        <output data-testid="concurrent-result">{concurrentResult.value}</output>
      </section>

      <section>
        <Await fallback={<p data-testid="streaming-fallback">Loading deterministic content...</p>}>
          <p data-testid="streamed-content">{message.value}</p>
        </Await>
      </section>
    </main>
  );
}

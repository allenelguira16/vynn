import "./app.css";
import { Catch, onDestroy } from "vynn";
import { createRouter, Router, toFileRouter } from "@vynn/router";

export default function App(props: { url: string }) {
  const router = createRouter({
    routes: toFileRouter("/src/pages"),
    url: props.url,
  });

  onDestroy(() => router.dispose());

  return (
    <Catch
      fallback={(error) => (
        <main class="grid min-h-screen place-items-center p-6">
          <section class="max-w-lg text-center">
            <h1 class="text-2xl font-bold">Something went wrong</h1>
            <pre class="mt-4 overflow-auto rounded-box bg-base-200 p-4 text-left">
              {String(error)}
            </pre>
            <a href="/" class="btn btn-primary mt-6">
              Return home
            </a>
          </section>
        </main>
      )}
    >
      <Router router={router} />
    </Catch>
  );
}

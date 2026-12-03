import "./app.css";
import { Catch, onDestroy } from "vynn";
import { createRouter, Router, toFileRouter } from "vynn-router";

export default function App(props: { url: string }) {
  const router = createRouter({
    routes: toFileRouter("/src/pages"),
    url: props.url,
  });

  onDestroy(() => router.dispose());

  return (
    <html data-theme="corporate">
      <head>
        <title>Vynn Notes</title>
        <link rel="icon" type="image/svg+xml" href="/vynn-logo.webp" />
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1.0" />
        <meta
          name="description"
          content="A notes app built with Vynn."
        />
      </head>
      <body>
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
      </body>
    </html>
  );
}

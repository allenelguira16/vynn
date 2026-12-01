import { $state } from "vynn";

import "./main.css";

export default function App() {
  const count = $state(0);

  return (
    <html lang="en">
      <head>
        <title>Vynn production preview fixture</title>
        <meta name="description" content="Production preview integration fixture." />
      </head>
      <body>
        <main>
          <h1>Production preview fixture</h1>
          <button id="counter" type="button" onClick={() => count.value++}>
            Count: {count.value}
          </button>
        </main>
      </body>
    </html>
  );
}

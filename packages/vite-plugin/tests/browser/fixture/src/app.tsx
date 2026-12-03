import { Portal, $state } from "vynn";

export default function App() {
  let focusTarget!: HTMLInputElement;
  let portalTarget!: HTMLDivElement;

  const count = $state(0);
  const portalVisible = $state(true);

  return (
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1.0" />
        <title>Vynn browser fixture</title>
      </head>
      <body>
        <main>
          <h1>Vynn browser fixture</h1>

          <output data-testid="count">{count.value}</output>
          <button type="button" onClick={() => count.value++}>
            Increment
          </button>

          <label>
            Focus target
            <input ref={focusTarget} aria-label="Focus target" />
          </label>
          <button type="button" onClick={() => focusTarget.focus()}>
            Focus target
          </button>

          <button
            type="button"
            onClick={() => (portalVisible.value = !portalVisible.value)}
          >
            Toggle portal
          </button>

          <div id="portal-root" ref={portalTarget} />

          {portalVisible.value ? (
            <Portal mount={portalTarget}>
              <section role="status">
                <p>Portal content</p>
                <button type="button" onClick={() => count.value++}>
                  Increment from portal
                </button>
              </section>
            </Portal>
          ) : null}
        </main>
      </body>
    </html>
  );
}

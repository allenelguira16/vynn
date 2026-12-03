import "./app.css";

export default function App(props: { url: string }) {
  return (
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1.0" />
        <title>Vynn production deployment fixture</title>
      </head>
      <body>
        <main>
          <h1>Vynn production deployment fixture</h1>
          <p>{props.url}</p>
        </main>
      </body>
    </html>
  );
}

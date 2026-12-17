import "./app.css";

export default function App(props: { url: string }) {
  return (
    <main id="csr-app">
      <h1>Vynn production CSR application</h1>
      <p>{props.url}</p>
    </main>
  );
}

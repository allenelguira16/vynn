import "./app.css";

export default function App(props: { url: string }) {
  return (
    <main>
      <h1>Vynn production deployment fixture</h1>
      <p>{props.url}</p>
    </main>
  );
}

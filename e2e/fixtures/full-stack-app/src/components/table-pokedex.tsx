type Pokemon = {
  name: string;
  url: string;
};

const initialPokemon: Pokemon[] = [
  { name: "Bulbasaur", url: "/pokemon/1" },
  { name: "Ivysaur", url: "/pokemon/2" },
  { name: "Venusaur", url: "/pokemon/3" },
];

export default function TablePokedex() {
  const rows = initialPokemon;

  return (
    <main id="table-pokedex-page">
      <h1>PokeDex List</h1>
      <table id="pokedex-table">
        <thead>
          <tr><th>ID</th><th>Name</th><th>URL</th></tr>
        </thead>
        <tbody>
          {rows.map(({ name, url }, index) => (
            <Row name={name} url={url} index={index} key={name} />
          ))}
        </tbody>
      </table>
    </main>
  );
}

function Row(props: { name: string; url: string; index: number }) {
  const showUrlOnClick = (url: string) => () => {
    (window as Window & { __lastPokedexURL?: string }).__lastPokedexURL = url;
  };

  return (
    <tr>
      <td>{props.index + 1}</td>
      <td>{props.name}</td>
      <td onClick={showUrlOnClick(props.url)}>{props.url}</td>
    </tr>
  );
}

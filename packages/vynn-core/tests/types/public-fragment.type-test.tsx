/** @jsxImportSource vynn */

import { Fragment } from "vynn";

const items: Array<{ id: string; name: string; description: string }> = [
  { id: "apple", name: "Apple", description: "A fruit" },
];

export const rows = items.map((item) => (
  <Fragment key={item.id}>
    <dt>{item.name}</dt>
    <dd>{item.description}</dd>
  </Fragment>
));

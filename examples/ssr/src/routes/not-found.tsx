import { Link } from "@vynn-new/router";

export default function NotFoundPage() {
  return (
    <>
      <h2 id="route-heading">Page not found</h2>
      <p class="route-intro">The router could not match this URL.</p>
      <Link href="/">Return home</Link>
    </>
  );
}

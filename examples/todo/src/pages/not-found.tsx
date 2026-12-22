import { $location } from "@vynn/router";

export default function NotFoundPage() {
  return <div>Page {$location.pathname} does not exist</div>;
}

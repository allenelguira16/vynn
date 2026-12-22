import { lazy } from "@vynn-next/render";
import {
  Link,
  Router,
  redirect,
  type Route,
  type RouteComponentProps
} from "@vynn-new/router";
import HomePage from "./routes/home";
import UserPage from "./routes/user";
import SearchPage from "./routes/search";
import NotFoundPage from "./routes/not-found";
import "./app.css";

const AboutPage = lazy(() => import("./routes/about"));

function AppLayout({ children }: RouteComponentProps) {
  return (
    <main class="page-shell">
      <p class="eyebrow">Vynn · VRE2 router + streaming SSR</p>
      <header class="site-header">
        <div>
          <h1 class="site-title">One app. Multiple routes.</h1>
          <p class="intro">
            The server matches the request URL, streams the selected route, and the browser
            hydrates that same route before client-side navigation takes over.
          </p>
        </div>
        <nav class="route-nav" aria-label="Main navigation">
          <Link href="/" exact activeClass="active">Home</Link>
          <Link href="/about" activeClass="active">About</Link>
          <Link href="/users/42?tab=activity" activeClass="active">User 42</Link>
          <Link href="/search?q=router" activeClass="active">Search</Link>
        </nav>
      </header>

      <section id="route-content" class="route-panel">
        {children}
      </section>

      <p class="footnote">
        Try opening <code>/about</code> or <code>/users/42?tab=activity</code> directly.
        Those deep links are rendered on the server too.
      </p>
    </main>
  );
}

const routes: Route[] = [
  {
    path: "/",
    component: AppLayout,
    children: [
      { path: "/", component: HomePage },
      { path: "about", component: AboutPage },
      {
        path: "users/:id",
        component: UserPage,
        beforeLoad: ({ params }) => {
          if (params.id === "0") redirect("/about");
        }
      },
      { path: "search", component: SearchPage }
    ]
  }
];

type AppProps = {
  /** The request URL used by SSR and the same URL used by browser hydration. */
  url: string;
};

export default function App({ url }: AppProps) {
  return <Router routes={routes} url={url} notFound={NotFoundPage} />;
}

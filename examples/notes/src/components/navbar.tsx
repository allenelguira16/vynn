import { $computed } from "vynn";
import { $location, $search, replace } from "@vynn/router";

import { NotesIcon, PinIcon, SearchIcon, TrashIcon } from "./icons";

type NoteView = "all" | "pinned" | "trash";

export function Navbar() {
  const view = $computed<NoteView>(() => {
    const type = $search.type;
    return type === "pinned" || type === "trash" ? type : "all";
  });
  const query = $computed(() => (typeof $search.q === "string" ? $search.q : ""));

  function updateSearchQuery(value: string) {
    const params = new URLSearchParams($location.search);
    if (value) params.set("q", value);
    else params.delete("q");

    const search = params.toString();
    replace($location.pathname + (search ? "?" + search : "") + $location.hash);
  }

  return (
    <aside class="w-56 shrink-0 border-r border-base-300 bg-base-100 p-4">
      <nav class="flex h-full flex-col gap-4" aria-label="Notes navigation">
        <label class="input w-full" aria-label="Search notes">
          <SearchIcon class="size-5 opacity-50" />
          <input
            type="search"
            class="grow"
            placeholder="Search notes"
            value={query.value}
            onInput={(event) => updateSearchQuery(event.currentTarget.value)}
          />
          {query.value ? (
            <button
              type="button"
              class="btn btn-ghost btn-xs"
              aria-label="Clear search"
              onClick={() => updateSearchQuery("")}
            >
              Clear
            </button>
          ) : null}
        </label>

        <ul class="menu w-full gap-1 p-0">
          <li
            class={view.value === "all" ? "menu-active" : ""}
            onClick={() => ($search.type = "all")}
          >
            <div>
              <NotesIcon class="size-5" />
              All notes
            </div>
          </li>
          <li
            class={view.value === "pinned" ? "menu-active" : ""}
            onClick={() => ($search.type = "pinned")}
          >
            <div>
              <PinIcon class="size-5" />
              Pinned
            </div>
          </li>
          <li
            class={view.value === "trash" ? "menu-active" : ""}
            onClick={() => ($search.type = "trash")}
          >
            <div>
              <TrashIcon class="size-5" />
              Trash
            </div>
          </li>
        </ul>

        <div class="mt-auto rounded-box bg-base-200 p-3 text-xs text-base-content/60">
          Notes are stored in memory for this example. Refreshing the app resets the sample data.
        </div>
      </nav>
    </aside>
  );
}

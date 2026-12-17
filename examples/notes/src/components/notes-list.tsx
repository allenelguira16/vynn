import { $computed } from "vynn";
import { $search, Link } from "@vynn/router";

import { useNotes } from "../state/notes";

type NoteView = "all" | "pinned" | "trash";

export function NotesList() {
  const { notes, emptyTrash } = useNotes();
  const view = $computed<NoteView>(() => {
    const type = $search.type;
    return type === "pinned" || type === "trash" ? type : "all";
  });
  const query = $computed(() =>
    typeof $search.q === "string" ? $search.q.trim().toLowerCase() : "",
  );
  const trashCount = $computed(
    () => notes.filter((note) => note.isTrashed).length,
  );
  const visibleNotes = $computed(() => {
    const currentView = view.value;
    const currentQuery = query.value;

    return notes
      .filter((note) => {
        if (currentView === "trash" && !note.isTrashed) return false;
        if (currentView !== "trash" && note.isTrashed) return false;
        if (currentView === "pinned" && !note.isPinned) return false;
        if (!currentQuery) return true;

        return (
          note.title.toLowerCase().includes(currentQuery) ||
          note.description.toLowerCase().includes(currentQuery)
        );
      })
      .sort(
        (left, right) =>
          (currentView === "trash"
            ? 0
            : Number(right.isPinned) - Number(left.isPinned)) ||
          right.dateUpdated.getTime() - left.dateUpdated.getTime(),
      );
  });

  function getNoteHref(id: number) {
    const params = new URLSearchParams();
    params.set("type", view.value);
    if (query.value) params.set("q", query.value);
    return "/" + id + "?" + params.toString();
  }

  function handleEmptyTrash() {
    if (
      trashCount.value > 0 &&
      window.confirm("Permanently delete all notes in the trash? This cannot be undone.")
    ) {
      emptyTrash();
    }
  }

  return (
    <aside class="flex w-80 shrink-0 flex-col border-r border-base-300 bg-base-100">
      <div class="flex items-center justify-between gap-2 border-b border-base-300 px-4 py-3">
        <h2 class="font-semibold">
          {view.value === "all"
            ? "All notes"
            : view.value === "pinned"
              ? "Pinned notes"
              : "Trash"}
        </h2>
        <div class="flex items-center gap-2">
          <span class="badge badge-ghost">{visibleNotes.value.length}</span>
          {view.value === "trash" ? (
            <button
              type="button"
              class="btn btn-error btn-xs btn-outline"
              disabled={trashCount.value === 0}
              onClick={handleEmptyTrash}
            >
              Empty
            </button>
          ) : null}
        </div>
      </div>

      {visibleNotes.value.length > 0 ? (
        <ul class="flex flex-col gap-2 overflow-y-auto p-3" aria-label="Notes">
          {visibleNotes.value.map((note) => (
            <li key={note.id}>
              <Link
                href={getNoteHref(note.id)}
                class="card card-border bg-base-100 transition-colors hover:bg-base-200"
                activeClass="border-primary bg-base-200"
              >
                <div class="card-body gap-2 p-4">
                  <div class="flex items-start justify-between gap-2">
                    <h3 class="card-title line-clamp-1 text-base">{note.title}</h3>
                    {note.isPinned && !note.isTrashed ? (
                      <span class="badge badge-sm badge-outline">Pinned</span>
                    ) : null}
                  </div>
                  <p class="line-clamp-3 min-h-12 text-sm text-base-content/70">
                    {note.description || "No description"}
                  </p>
                  <span class="text-xs text-base-content/50">
                    Updated {note.dateUpdated.toLocaleDateString()}
                  </span>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <div class="m-4 rounded-box bg-base-200 px-4 py-8 text-center">
          <p class="font-medium">
            {query.value
              ? "No matching notes"
              : view.value === "trash"
                ? "Trash is empty"
                : view.value === "pinned"
                  ? "No pinned notes"
                  : "No notes yet"}
          </p>
          <p class="mt-1 text-sm text-base-content/60">
            {query.value
              ? "Try a different search."
              : view.value === "trash"
                ? "Notes you move to the trash will appear here."
                : view.value === "pinned"
                  ? "Pin a note to keep it close."
                  : "Create your first note to get started."}
          </p>
        </div>
      )}
    </aside>
  );
}

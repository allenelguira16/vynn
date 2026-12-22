import { $computed, $effect, type SubmitEventHandler } from "vynn";
import { $params, $search, navigate } from "@vynn/router";

import { ArrowLeftIcon } from "../../components/icons";

import { useNotes } from "../../state/notes";

type NoteView = "all" | "pinned" | "trash";

export default function NotePage() {
  const noteId = $computed(() => Number($params.id));
  const { notes, updateNote, togglePinned, moveToTrash, restoreNote, deletePermanently } =
    useNotes();
  const note = $computed(() =>
    notes.find((item) => item.id === noteId.value),
  );
  const view = $computed<NoteView>(() => {
    const type = $search.type;
    return type === "pinned" || type === "trash" ? type : "all";
  });
  const query = $computed(() =>
    typeof $search.q === "string" ? $search.q : "",
  );

  // Keep the browser tab title in sync with the reactive note.
  $effect(() => {
    if (typeof document === "undefined") return;

    const previousTitle = document.title;
    const title = note.value?.title;
    document.title = title ? title + " · Vynn Notes" : "Note not found · Vynn Notes";

    return () => {
      document.title = previousTitle;
    };
  });

  function returnToList(nextView?: NoteView) {
    const params = new URLSearchParams();
    params.set("type", nextView ?? view.value);
    if (query.value) params.set("q", query.value);
    navigate("/?" + params.toString());
  }

  const handleSave: SubmitEventHandler<HTMLFormElement> = (event) => {
    event.preventDefault();

    const currentNote = note.value;
    if (!currentNote) return;

    const formData = new FormData(event.currentTarget);
    const title = String(formData.get("title") ?? "").trim();
    const description = String(formData.get("description") ?? "").trim();

    if (!title) return;
    updateNote(currentNote.id, title, description);
  };

  return (
    <>
      {note.value ? (
        <section class="mx-auto max-w-3xl">
          <div class="mb-6 flex flex-wrap items-center justify-between gap-3">
            <button
              type="button"
              class="btn btn-ghost btn-sm"
              onClick={() => returnToList()}
            >
              <ArrowLeftIcon class="size-4" />
              Back to list
            </button>

            <div class="flex flex-wrap gap-2">
              {note.value.isTrashed ? (
                <>
                  <button
                    type="button"
                    class="btn btn-outline btn-sm"
                    onClick={() => {
                      const currentNote = note.value;
                      if (!currentNote) return;
                      restoreNote(currentNote.id);
                      returnToList("all");
                    }}
                  >
                    Restore note
                  </button>
                  <button
                    type="button"
                    class="btn btn-error btn-sm"
                    onClick={() => {
                      const currentNote = note.value;
                      if (!currentNote) return;
                      if (!window.confirm("Delete this note permanently? This cannot be undone.")) return;
                      deletePermanently(currentNote.id);
                      returnToList("trash");
                    }}
                  >
                    Delete permanently
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    class="btn btn-ghost btn-sm"
                    onClick={() => {
                      const currentNote = note.value;
                      if (currentNote) togglePinned(currentNote.id);
                    }}
                  >
                    {note.value.isPinned ? "Unpin" : "Pin"}
                  </button>
                  <button
                    type="button"
                    class="btn btn-outline btn-sm"
                    onClick={() => {
                      const currentNote = note.value;
                      if (!currentNote) return;
                      moveToTrash(currentNote.id);
                      returnToList("trash");
                    }}
                  >
                    Move to trash
                  </button>
                </>
              )}
            </div>
          </div>

          <div class="mb-5">
            <p class="text-xs uppercase tracking-widest text-base-content/50">
              {note.value.isTrashed
                ? "In trash"
                : note.value.isPinned
                  ? "Pinned note"
                  : "Note"}
            </p>
            <p class="mt-1 text-sm text-base-content/50">
              Created {note.value.dateCreated.toLocaleString()} · Updated{" "}
              {note.value.dateUpdated.toLocaleString()}
            </p>
          </div>

          <form onSubmit={handleSave} class="card bg-base-100 shadow-sm">
            <div class="card-body gap-5">
              <fieldset class="fieldset">
                <label class="label" for="note-title">
                  Title
                </label>
                <input
                  type="text"
                  id="note-title"
                  name="title"
                  class="input input-lg w-full"
                  value={note.value.title}
                  maxlength={120}
                  required
                  disabled={note.value.isTrashed}
                />
              </fieldset>

              <fieldset class="fieldset">
                <label class="label" for="note-description">
                  Description
                </label>
                <textarea
                  id="note-description"
                  name="description"
                  class="textarea min-h-[50vh] w-full"
                  value={note.value.description}
                  placeholder="Write something..."
                  disabled={note.value.isTrashed}
                />
              </fieldset>

              {note.value.isTrashed ? (
                <p class="text-sm text-base-content/60">
                  This note is in the trash. Restore it before making changes.
                </p>
              ) : (
                <div class="flex justify-end">
                  <button type="submit" class="btn btn-primary">
                    Save changes
                  </button>
                </div>
              )}
            </div>
          </form>
        </section>
      ) : (
        <section class="mx-auto max-w-xl py-12 text-center">
          <h1 class="text-2xl font-bold">Note not found</h1>
          <p class="mt-2 text-base-content/60">
            It may have been deleted or the link may be out of date.
          </p>
          <button type="button" class="btn btn-primary mt-6" onClick={() => returnToList()}>
            Back to notes
          </button>
        </section>
      )}
    </>
  );
}

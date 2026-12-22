import type { SubmitEventHandler } from "vynn";
import { navigate } from "@vynn/router";

import { PlusIcon } from "./icons";

import { useNotes } from "../state/notes";

export function AddNote() {
  let dialogRef!: HTMLDialogElement;
  const { createNote } = useNotes();

  const handleAddNote: SubmitEventHandler<HTMLFormElement> = (event) => {
    event.preventDefault();

    const form = event.currentTarget;
    const formData = new FormData(form);
    const title = String(formData.get("title") ?? "").trim();
    const description = String(formData.get("description") ?? "").trim();

    if (!title) return;

    const id = createNote(title, description);
    form.reset();
    dialogRef.close();
    navigate("/" + id + "?type=all");
  };

  return (
    <>
      <button
        type="button"
        class="btn btn-primary"
        onClick={() => dialogRef.showModal()}
      >
        <PlusIcon class="size-4" />
        Add note
      </button>

      <dialog ref={dialogRef} class="modal">
        <form class="modal-box flex flex-col gap-4" onSubmit={handleAddNote}>
          <div>
            <h2 class="text-xl font-bold">Create a note</h2>
            <p class="mt-1 text-sm text-base-content/60">
              Give your note a title and add any details you need.
            </p>
          </div>

          <fieldset class="fieldset">
            <label class="label" for="new-note-title">
              Title
            </label>
            <input
              type="text"
              id="new-note-title"
              name="title"
              class="input w-full"
              placeholder="Note title"
              maxlength={120}
              required
              autofocus
            />
          </fieldset>

          <fieldset class="fieldset">
            <label class="label" for="new-note-description">
              Description
            </label>
            <textarea
              id="new-note-description"
              name="description"
              class="textarea min-h-32 w-full"
              placeholder="Write something..."
            />
          </fieldset>

          <div class="modal-action">
            <button
              type="button"
              class="btn btn-ghost"
              onClick={() => dialogRef.close()}
            >
              Cancel
            </button>
            <button type="submit" class="btn btn-primary">
              Create note
            </button>
          </div>
        </form>

        <form method="dialog" class="modal-backdrop">
          <button aria-label="Close dialog">close</button>
        </form>
      </dialog>
    </>
  );
}

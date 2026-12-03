import { $store, createContext, type Store } from "vynn";

export type Note = {
  id: number;
  title: string;
  description: string;
  isPinned: boolean;
  isTrashed: boolean;
  dateCreated: Date;
  dateUpdated: Date;
};

export type NotesState = {
  notes: Store<Note[]>;
  createNote(title: string, description: string): number;
  updateNote(id: number, title: string, description: string): boolean;
  togglePinned(id: number): void;
  moveToTrash(id: number): void;
  restoreNote(id: number): void;
  deletePermanently(id: number): void;
  emptyTrash(): void;
};

export const [NotesProvider, useNotes] = createContext<NotesState>();

/**
 * Create the notes store inside the app's layout owner.
 * Keeping mutable application state out of module scope prevents SSR requests
 * from sharing one user's notes with another request.
 */
export function createNotesState(): NotesState {
  const now = new Date();
  const notes = $store<Note[]>([
    {
      id: 1,
      title: "Welcome to Vynn Notes",
      description:
        "Create a note, pin the ones you need, and move old notes to the trash. This example keeps its data in memory.",
      isPinned: true,
      isTrashed: false,
      dateCreated: now,
      dateUpdated: now,
    },
    {
      id: 2,
      title: "A small reminder",
      description:
        "Try the search field and the All Notes, Pinned, and Trash views.",
      isPinned: false,
      isTrashed: false,
      dateCreated: now,
      dateUpdated: now,
    },
  ]);
  let nextId = notes.reduce((highest, note) => Math.max(highest, note.id), 0) + 1;

  return {
    notes,

    createNote(title, description) {
      const id = nextId++;
      const now = new Date();

      notes.unshift({
        id,
        title,
        description,
        isPinned: false,
        isTrashed: false,
        dateCreated: now,
        dateUpdated: now,
      });

      return id;
    },

    updateNote(id, title, description) {
      const note = notes.find((item) => item.id === id);
      if (!note || note.isTrashed) return false;

      note.title = title;
      note.description = description;
      note.dateUpdated = new Date();
      return true;
    },

    togglePinned(id) {
      const note = notes.find((item) => item.id === id);
      if (!note || note.isTrashed) return;

      note.isPinned = !note.isPinned;
      note.dateUpdated = new Date();
    },

    moveToTrash(id) {
      const note = notes.find((item) => item.id === id);
      if (!note) return;

      note.isTrashed = true;
      note.dateUpdated = new Date();
    },

    restoreNote(id) {
      const note = notes.find((item) => item.id === id);
      if (!note) return;

      note.isTrashed = false;
      note.dateUpdated = new Date();
    },

    deletePermanently(id) {
      const index = notes.findIndex((item) => item.id === id);
      if (index !== -1) notes.splice(index, 1);
    },

    emptyTrash() {
      for (let index = notes.length - 1; index >= 0; index--) {
        if (notes[index]!.isTrashed) notes.splice(index, 1);
      }
    },
  };
}

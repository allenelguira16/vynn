import type { PropsWithChildren } from "vynn";

import { AddNote } from "../components/add-note";
import { Navbar } from "../components/navbar";
import { NotesList } from "../components/notes-list";
import { createNotesState, NotesProvider } from "../state/notes";

export default function Layout({ children }: PropsWithChildren) {
  const notesState = createNotesState();

  return (
    <NotesProvider value={notesState}>
      <div class="min-h-screen bg-base-200">
        <header class="navbar h-16 border-b border-base-300 bg-base-100 px-4">
          <div class="flex-1">
            <a href="/" class="text-xl font-bold tracking-tight">
              Vynn Notes
            </a>
            <span class="ml-3 hidden text-sm text-base-content/50 sm:inline">
              A simple place for your thoughts
            </span>
          </div>
          <div class="flex-none">
            <AddNote />
          </div>
        </header>

        <div class="flex min-h-[calc(100vh-4rem)]">
          <Navbar />
          <NotesList />
          <main class="min-w-0 flex-1 overflow-y-auto p-4 sm:p-8">
            {children}
          </main>
        </div>
      </div>
    </NotesProvider>
  );
}

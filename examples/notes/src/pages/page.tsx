import { PencilIcon } from "../components/icons";

export default function HomePage() {
  return (
    <section class="grid min-h-[60vh] place-items-center">
      <div class="max-w-md text-center">
        <div class="mx-auto mb-4 grid size-16 place-items-center rounded-2xl bg-primary/10 text-primary">
          <PencilIcon class="size-8" />
        </div>
        <h1 class="text-2xl font-bold">Your notes, in one place</h1>
        <p class="mt-2 text-base-content/60">
          Choose a note from the list, or create a new one to capture an idea before it disappears.
        </p>
      </div>
    </section>
  );
}

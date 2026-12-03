import { $computed, $store, type SubmitEventHandler } from "vynn";

type Todo = {
  id: number;
  task: string;
  isFinished: boolean;
};

type TodoFilter = "all" | "active" | "completed";

type TodoListProps = {
  items: Todo[];
  onToggle: (id: number) => void;
  onRemove: (id: number) => void;
};

export default function TodoPage() {
  let taskInput!: HTMLInputElement;
  let nextTodoId = 3;

  const todos = $store<Todo[]>([
    { id: 1, task: "Review the Vynn examples", isFinished: false },
    { id: 2, task: "Ship something useful", isFinished: true },
  ]);
  const filter = $store({ type: "all" as TodoFilter });

  const visibleTodos = $computed(() =>
    todos.filter((todo) => {
      if (filter.type === "active") return !todo.isFinished;
      if (filter.type === "completed") return todo.isFinished;
      return true;
    }),
  );
  const remainingCount = $computed(
    () => todos.filter((todo) => !todo.isFinished).length,
  );
  const completedCount = $computed(
    () => todos.filter((todo) => todo.isFinished).length,
  );

  const addTodo: SubmitEventHandler<HTMLFormElement> = (event) => {
    event.preventDefault();

    const task = taskInput.value.trim();
    if (!task) return;

    todos.push({
      id: nextTodoId++,
      task,
      isFinished: false,
    });

    taskInput.value = "";
    taskInput.focus();
  };

  function toggleTodo(id: number) {
    const todo = todos.find((item) => item.id === id);
    if (todo) todo.isFinished = !todo.isFinished;
  }

  function removeTodo(id: number) {
    const index = todos.findIndex((item) => item.id === id);
    if (index !== -1) todos.splice(index, 1);
  }

  function clearCompleted() {
    for (let index = todos.length - 1; index >= 0; index--) {
      if (todos[index]!.isFinished) todos.splice(index, 1);
    }
  }

  const filters: { value: TodoFilter; label: string }[] = [
    { value: "all", label: "All" },
    { value: "active", label: "Active" },
    { value: "completed", label: "Completed" },
  ];

  return (
    <main class="grid min-h-screen place-items-center bg-base-200 p-4">
      <section class="card w-full max-w-xl bg-base-100 shadow-xl">
        <div class="card-body gap-6">
          <header>
            <p class="text-sm font-semibold uppercase tracking-widest text-primary">
              A Vynn example
            </p>
            <h1 class="mt-1 text-3xl font-bold">Todo</h1>
            <p class="mt-1 text-sm text-base-content/60">
              Keep the little things moving.
            </p>
          </header>

          <form onSubmit={addTodo} class="flex gap-2">
            <input
              ref={taskInput}
              type="text"
              placeholder="What needs to get done?"
              aria-label="New task"
              class="input min-w-0 flex-1"
              required
            />
            <button type="submit" class="btn btn-primary">
              Add task
            </button>
          </form>

          <div class="flex flex-wrap items-center justify-between gap-3">
            <div role="group" aria-label="Filter tasks" class="join">
              {filters.map(({ value, label }) => (
                <button
                  type="button"
                  class={"btn btn-sm join-item " + (filter.type === value ? "btn-active" : "btn-ghost")}
                  aria-pressed={filter.type === value}
                  onClick={() => (filter.type = value)}
                >
                  {label}
                </button>
              ))}
            </div>
            <span class="text-sm text-base-content/60">
              {remainingCount.value} {remainingCount.value === 1 ? "task" : "tasks"} left
            </span>
          </div>

          <TodoList
            items={visibleTodos.value}
            onToggle={toggleTodo}
            onRemove={removeTodo}
          />

          <footer class="flex flex-wrap items-center justify-between gap-2 border-t border-base-300 pt-4">
            <span class="text-xs text-base-content/60">
              {completedCount.value} completed
            </span>
            <button
              type="button"
              class="btn btn-ghost btn-sm"
              disabled={completedCount.value === 0}
              onClick={clearCompleted}
            >
              Clear completed
            </button>
          </footer>
        </div>
      </section>
    </main>
  );
}

function TodoList({ items, onToggle, onRemove }: TodoListProps) {
  if (items.length === 0) {
    return (
      <div class="rounded-box bg-base-200 px-4 py-8 text-center">
        <p class="font-medium">Nothing here yet</p>
        <p class="mt-1 text-sm text-base-content/60">
          Add a task or choose another filter.
        </p>
      </div>
    );
  }

  return (
    <ul class="flex flex-col gap-2" aria-label="Tasks">
      {items.map((todo) => (
        <li
          key={todo.id}
          class="flex items-center gap-3 rounded-box border border-base-300 px-3 py-3"
        >
          <input
            type="checkbox"
            class="checkbox checkbox-primary"
            checked={todo.isFinished}
            aria-label={"Mark " + todo.task + " as " + (todo.isFinished ? "active" : "completed")}
            onChange={() => onToggle(todo.id)}
          />
          <span class={"min-w-0 flex-1 break-words " + (todo.isFinished ? "text-base-content/50 line-through" : "")}>
            {todo.task}
          </span>
          <button
            type="button"
            class="btn btn-ghost btn-xs"
            aria-label={"Delete " + todo.task}
            onClick={() => onRemove(todo.id)}
          >
            Delete
          </button>
        </li>
      ))}
    </ul>
  );
}

import { $store } from "vynn";
import { MemberCard } from "../components/member-card";

type Member = {
  id: number;
  name: string;
  role: string;
  status: "active" | "away";
};

export default function MemberPage() {
  let nextId = 4;
  const members = $store<Member[]>([
    {
      id: 1,
      name: "Ada Lovelace",
      role: "Software Engineer",
      status: "active",
    },
    {
      id: 2,
      name: "Alan Turing",
      role: "Computer Scientist",
      status: "away",
    },
    {
      id: 3,
      name: "Grace Hopper",
      role: "Compiler Engineer",
      status: "active",
    },
  ]);

  function updateFirstMember() {
    const member = members[0];
    if (!member) return;

    members[0] = {
      ...member,
      name: "Ada Lovelace (Updated)",
      status: "away",
    };
  }

  function addMember() {
    members.push({
      id: nextId,
      name: `New Member ${nextId}`,
      role: "Software Engineer",
      status: "active",
    });
    nextId++;
  }

  function removeLastMember() {
    members.pop();
  }

  function reverseMembers() {
    members.reverse();
  }

  return (
    <main class="mx-auto max-w-2xl space-y-6 p-8">
      <header>
        <h1 class="text-3xl font-bold">Member List</h1>
        <p class="mt-2 opacity-60">
          Testing imported component callbacks with index keys in Vynn's
          reactive lists.
        </p>
      </header>

      <div class="flex flex-wrap gap-2">
        <button class="btn btn-primary" onClick={updateFirstMember}>
          Update first
        </button>
        <button class="btn btn-secondary" onClick={addMember}>
          Add member
        </button>
        <button
          class="btn btn-error"
          onClick={removeLastMember}
          disabled={members.length === 0}
        >
          Remove last
        </button>
        <button class="btn btn-outline" onClick={reverseMembers}>
          Reverse
        </button>
      </div>

      <p class="text-sm opacity-60">Total members: {members.length}</p>

      <ul class="space-y-3">
        {members.map((member, index) => (
          <MemberCard
            key={index}
            id={member.id}
            name={member.name}
            role={member.role}
            status={member.status}
            rowIndex={index}
          />
        ))}
      </ul>
    </main>
  );
}

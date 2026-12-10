import { requireAdmin } from "@/lib/admin/guard";
import { mockUsers } from "@/lib/admin/mock";
import UsersTable from "./UsersTable";

export default async function UsersPage() {
  await requireAdmin();
  return (
    <div className="space-y-6">
      <h1 className="text-balance text-2xl font-bold">Users</h1>
      <UsersTable users={mockUsers} />
    </div>
  );
}

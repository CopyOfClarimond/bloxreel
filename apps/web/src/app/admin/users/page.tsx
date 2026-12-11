import { requireAdmin } from "@/lib/admin/guard";
import { getUsers } from "@/lib/admin/data";
import UsersTable from "./UsersTable";

export const instant = false; // private admin page, blocking render is fine

export default async function UsersPage() {
  await requireAdmin();
  return (
    <div className="space-y-6">
      <h1 className="text-balance text-2xl font-bold">Users</h1>
      <UsersTable users={await getUsers()} />
    </div>
  );
}

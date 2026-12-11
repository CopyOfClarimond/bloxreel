import { requireAdmin } from "@/lib/admin/guard";
import { getFailedPosts } from "@/lib/admin/data";
import PostsTable from "./PostsTable";

export const instant = false; // private admin page, blocking render is fine

export default async function PostsPage() {
  await requireAdmin();
  return (
    <div className="space-y-6">
      <h1 className="text-balance text-2xl font-bold">Failed posts</h1>
      <PostsTable posts={await getFailedPosts()} />
    </div>
  );
}

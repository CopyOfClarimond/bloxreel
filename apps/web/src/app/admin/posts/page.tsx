import { requireAdmin } from "@/lib/admin/guard";
import { mockFailedPosts } from "@/lib/admin/mock";
import PostsTable from "./PostsTable";

export default async function PostsPage() {
  await requireAdmin();
  return (
    <div className="space-y-6">
      <h1 className="text-balance text-2xl font-bold">Failed posts</h1>
      <PostsTable posts={mockFailedPosts} />
    </div>
  );
}

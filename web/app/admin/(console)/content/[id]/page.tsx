"use client";

import { useQuery } from "@tanstack/react-query";
import { use } from "react";
import { PostEditor } from "@/components/admin/post-editor";
import { ErrorNote, Loading } from "@/components/admin/ui/misc";
import { adminAPI } from "@/lib/admin/admin-api";
import { keys } from "@/lib/admin/hooks";

export default function EditPostPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const post = useQuery({ queryKey: keys.post(id), queryFn: () => adminAPI.post(id) });
  if (post.isPending) return <Loading />;
  if (post.error) return <ErrorNote error={post.error} />;
  return <PostEditor key={post.data.id} post={post.data} />;
}

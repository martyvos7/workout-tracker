"use client";
import { Avatar } from "@/components/Avatar";
import { usePicture } from "@/lib/avatars";

/** Picture of a client (for their trainer) or of a trainer (for their client), loaded when it shows. */
export function PersonAvatar({ id, role = "client", name, size }: { id: string; role?: "client" | "trainer"; name: string; size?: number }) {
  return <Avatar src={usePicture(id, role)} name={name} size={size} />;
}

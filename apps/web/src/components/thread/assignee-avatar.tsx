import { useQuery } from "@tanstack/react-query";
import { cn } from "cn";
import { UserAvatar } from "#/components/entity-avatars.tsx";
import { colorFor } from "#/lib/person-color.ts";
import { membersQuery } from "#/lib/workspace.ts";

interface AssigneeAvatarProps {
  className?: string;
  size?: number;
  /** The assignee's user id; renders nothing when unset. */
  userId: string | undefined;
}

const DEFAULT_SIZE = 16;

/** A thread's assignee as a small round avatar (rows and board cards). */
export const AssigneeAvatar = ({
  className,
  size = DEFAULT_SIZE,
  userId,
}: AssigneeAvatarProps) => {
  const { data } = useQuery(membersQuery);
  if (!userId) {
    return null;
  }
  const member = data?.members.find((item) => item.userId === userId);
  const name = member?.name ?? "A teammate";
  return (
    <span
      className={cn("inline-flex shrink-0", className)}
      title={`Assigned to ${name}`}
    >
      <span className="sr-only">Assigned to {name}</span>
      <UserAvatar
        color={colorFor(userId)}
        image={member?.image}
        name={name}
        size={size}
      />
    </span>
  );
};

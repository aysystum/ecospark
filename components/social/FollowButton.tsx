"use client";

import { useState, useTransition } from "react";
import { UserMinus, UserPlus } from "lucide-react";
import { setFollowAction } from "@/app/(app)/u/[username]/actions";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/cn";

/**
 * The optimistic follow flip: the button answers instantly, the server is the
 * truth, and a refusal rolls the state back with the reason.
 */
export function FollowButton({ username, initial, size = "md", onChange }: { username: string; initial: boolean; size?: "sm" | "md"; onChange?: (following: boolean) => void }) {
  const [following, setFollowing] = useState(initial);
  const [pending, start] = useTransition();

  const toggle = () => {
    const next = !following;
    setFollowing(next); // optimistic
    onChange?.(next);
    start(async () => {
      const r = await setFollowAction({ username, follow: next });
      if (!r.ok) {
        setFollowing(!next); // roll back
        onChange?.(!next);
        return;
      }
      setFollowing(r.following);
      onChange?.(r.following);
    });
  };

  return (
    <Button
      onClick={toggle}
      disabled={pending}
      variant={following ? "secondary" : "primary"}
      size={size}
      className={cn(size === "sm" && "px-3 py-1.5 text-xs")}
      aria-pressed={following}
    >
      {following ? <UserMinus className="size-4" aria-hidden /> : <UserPlus className="size-4" aria-hidden />}
      {following ? "Following" : "Follow"}
    </Button>
  );
}

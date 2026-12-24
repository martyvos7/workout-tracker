"use client";
import { useAuth } from "./auth";
import { checkinStatus } from "./checkins";
import { getSchedule, listCheckins } from "./checkins-data";
import { getIntake } from "./onboarding-api";
import { useLoad } from "./useLoad";

/** What a client still has to do for their trainer. Nothing until it's known, and when it can't be loaded. */
export function useCoachingTodo(on = true) {
  const { user } = useAuth();
  const id = on ? user?.id : undefined;
  const checkin = useLoad(async () => {
    if (!id) return null;
    const [s, list] = await Promise.all([getSchedule(id), listCheckins(id, 8)]);
    return checkinStatus(s, new Date(), Object.fromEntries(list.map((c) => [c.due_on, c.status])));
  }, [id]);
  const intake = useLoad(async () => (id ? { done: !!(await getIntake(id)) } : null), [id]);
  return { checkin: checkin.data, intakeTodo: intake.data?.done === false };
}

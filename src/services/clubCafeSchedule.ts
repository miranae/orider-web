import { httpsCallable } from "firebase/functions";
import type { FirebaseServices } from "../contexts/FirebaseServicesContext";
import { parseLaraCafeSchedule, type ClubCafeSchedule } from "@shared/clubCafeSchedule";
export async function getClubCafeSchedule(groupId: string, services: Pick<FirebaseServices, "auth" | "functions" | "ensureAppCheckReady">): Promise<ClubCafeSchedule | null> {
  const viewer = services.auth.currentUser;
  await services.ensureAppCheckReady();
  if (services.auth.currentUser !== viewer) throw new Error("account_changed");
  const { data } = await httpsCallable<{groupId: string}, {schedule: ClubCafeSchedule | null}>(services.functions, "getClubCafeSchedule")({groupId});
  if (services.auth.currentUser !== viewer) throw new Error("account_changed");
  return parseLaraCafeSchedule(data.schedule);
}

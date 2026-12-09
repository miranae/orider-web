import { httpsCallable } from "firebase/functions";
import type { FirebaseServices } from "../contexts/FirebaseServicesContext";
import type { CourseSnapshotDoc } from "../features/courses/courseSnapshot";

export type PublicCourseServices = Pick<FirebaseServices, "auth" | "functions" | "ensureAppCheckReady">;

interface PublicCourseRequest {
  mode: "latest" | "popular" | "picker";
  limit: number;
  creatorId?: string;
  keyword?: string;
  cursor?: string | null;
}
interface PublicCoursePage {
  rows: CourseSnapshotDoc[];
  nextCursor: string | null;
}

export async function listPublicCourses(services: PublicCourseServices, request: PublicCourseRequest): Promise<PublicCoursePage> {
  // Longer keywords cannot match the callable's keyword contract.
  const { creatorId, keyword, ...pageRequest } = request;
  if (keyword && [...keyword].length > 200) return { rows: [], nextCursor: null };
  const viewer = services.auth.currentUser;
  await services.ensureAppCheckReady();
  if (viewer !== services.auth.currentUser) throw new Error("account_changed");
  const { data } = await httpsCallable<PublicCourseRequest, PublicCoursePage>(services.functions, "listPublicCourses")({
    ...pageRequest,
    ...(creatorId ? { creatorId } : {}),
    ...(keyword ? { keyword } : {}),
  });
  if (viewer !== services.auth.currentUser) throw new Error("account_changed");
  return data;
}

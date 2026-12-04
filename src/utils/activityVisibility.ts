import type { Visibility } from "@shared/types";

export const ACTIVITY_VISIBILITY_VALUES = ["everyone", "followers", "friends", "private"] as const satisfies readonly Visibility[];

export function activityVisibilityOptions(includeFollowers: boolean): readonly Visibility[] {
  return includeFollowers ? ACTIVITY_VISIBILITY_VALUES : ACTIVITY_VISIBILITY_VALUES.filter(value => value !== "followers");
}

export function isActivityVisibility(value: unknown): value is Visibility {
  return ACTIVITY_VISIBILITY_VALUES.some(option => option === value);
}

export function activityVisibilityOptionKeys(value: Visibility) {
  return {
    name: `activityVisibility.options.${value}.name` as const,
    description: `activityVisibility.options.${value}.description` as const,
  };
}

export function activityVisibilityKeys(value: unknown) {
  return isActivityVisibility(value) ? activityVisibilityOptionKeys(value) : { name: "activityVisibility.unknown" as const, description: undefined };
}

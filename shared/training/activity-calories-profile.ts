import type { ActivityCaloriesInput } from "./metabolism";

type KeytelInputs = Required<Pick<ActivityCaloriesInput, "ageYears" | "weightKg" | "gender">>;
export type CaloriesInputs = Record<keyof KeytelInputs, "profile" | "default">;
export type ProfileGender = KeytelInputs["gender"];

export function isValidProfileBirthYear(value: unknown, utcYear: number): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= utcYear - 120 && value < utcYear;
}

export function isProfileGender(value: unknown): value is ProfileGender {
  return value === "male" || value === "female";
}

/** The workout year is UTC so an import or replay uses the same age. */
export function resolveKeytelInputs(
  { birthYear, weightKg, gender }: { birthYear?: number; weightKg?: number; gender?: KeytelInputs["gender"] },
  workoutYear: number | undefined,
): { inputs: KeytelInputs; sources: CaloriesInputs } {
  const profileAge = workoutYear !== undefined && isValidProfileBirthYear(birthYear, workoutYear)
    ? workoutYear - birthYear : undefined;
  const profileWeight = weightKg !== undefined && weightKg >= 25 && weightKg <= 250 ? weightKg : undefined;
  return {
    inputs: { ageYears: profileAge ?? 30, weightKg: profileWeight ?? 70, gender: gender ?? "male" },
    sources: {
      ageYears: profileAge === undefined ? "default" : "profile",
      weightKg: profileWeight === undefined ? "default" : "profile",
      gender: gender === undefined ? "default" : "profile",
    },
  };
}

import { camelize } from "../mappers/case.js";

export function studentFromProfile(profile) {
  return profile ? { ...camelize(profile), grade: profile.grade_id } : null;
}

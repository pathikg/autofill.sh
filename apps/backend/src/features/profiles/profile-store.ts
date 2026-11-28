import {
  type OnboardingProfile,
  onboardingProfile,
} from "@autofill-sh/contracts";
import type { Pool } from "pg";

export function createProfileStore(database: Pool) {
  return {
    async find(userId: string): Promise<OnboardingProfile | null> {
      const { rows } = await database.query<{ basics: unknown }>(
        "select basics from autofill.profiles where user_id = $1",
        [userId],
      );
      return rows[0] ? onboardingProfile.parse(rows[0].basics) : null;
    },
    async save(userId: string, basics: OnboardingProfile): Promise<void> {
      await database.query(
        `insert into autofill.profiles (user_id, basics) values ($1, $2)
         on conflict (user_id) do update set basics = excluded.basics`,
        [userId, basics],
      );
    },
  };
}

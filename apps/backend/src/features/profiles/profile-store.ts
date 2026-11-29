import {
  type OnboardingProfile,
  onboardingProfile,
} from "@autofill-sh/contracts";
import type { Pool } from "pg";

export function createProfileStore(database: Pool) {
  return {
    async currentRevision(userId: string) {
      const { rows } = await database.query<{
        object_key: string;
        version: number;
      }>(
        `select r.object_key,r.version from autofill.profiles p
        join autofill.profile_revisions r on (r.user_id,r.id)=(p.user_id,p.current_revision_id)
        where p.user_id=$1`,
        [userId],
      );
      return rows[0] ?? null;
    },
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

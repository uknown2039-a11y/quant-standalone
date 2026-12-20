import { eq } from 'drizzle-orm';
import { db, withDbRetry } from './index.ts';
import { users } from './schema.ts';

export async function getOrCreateUser(uid: string, email: string, displayName?: string | null) {
  try {
    return await withDbRetry(async () => {
      const result = await db
        .insert(users)
        .values({
          uid,
          email: email || 'user@quant.local',
          displayName: displayName ?? null,
        })
        .onConflictDoUpdate({
          target: users.uid,
          set: {
            email: email || 'user@quant.local',
            ...(displayName ? { displayName } : {}),
            updatedAt: new Date(),
          },
        })
        .returning();
      return result[0];
    });
  } catch (error) {
    console.error('Database user upsert failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function updateUserPreferences(
  userId: number,
  prefs: Partial<{
    preferredVoice: string;
    preferredSpeed: number;
    readingTheme: 'dark' | 'light';
    readingFontSize: number;
    readingWidth: 'narrow' | 'normal' | 'wide';
    autoScroll: boolean;
    continuousPlayback: boolean;
  }>,
) {
  try {
    return await withDbRetry(async () => {
      const result = await db
        .update(users)
        .set({ ...prefs, updatedAt: new Date() })
        .where(eq(users.id, userId))
        .returning();
      return result[0];
    });
  } catch (error) {
    console.error('Database preferences update failed:', error);
    throw new Error('Failed to save preferences.', { cause: error });
  }
}

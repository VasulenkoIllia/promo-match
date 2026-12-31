// What the documents show of the user who makes them (docs/integrations.md, «Документи»; owner's decision 2026-12-31):
// a name and a photo, each user's own. The photo is in the database: its backup holds it, the photo volume has none.
import type { PrismaClient } from "../generated/prisma/client.js";
import { makeProfilePhoto } from "./photo.js";

export const PROFILE_PHOTO_PATH = "/api/profile/photo/";

export interface Profile {
  name: string | null;
  // Named by the photo's sha256, so a new one has a new address; null: none
  photoUrl: string | null;
}

export interface ProfileService {
  read(userId: number): Promise<Profile>;
  saveName(userId: number, name: string | null): Promise<Profile>;
  // ProfileInputError: not a picture that can be used
  savePhoto(userId: number, bytes: Buffer): Promise<Profile>;
  removePhoto(userId: number): Promise<Profile>;
  // The user's photo while it is this one; null otherwise
  photo(userId: number, sha256: string): Promise<Buffer | null>;
}

const SELECT = { name: true, photoSha256: true } as const;

function profileOf(row: { name: string | null; photoSha256: string | null } | null): Profile {
  return { name: row?.name ?? null, photoUrl: row?.photoSha256 ? `${PROFILE_PHOTO_PATH}${row.photoSha256}.jpg` : null };
}

export function createProfileService(db: PrismaClient): ProfileService {
  const save = async (userId: number, data: { name?: string | null; photo?: Uint8Array<ArrayBuffer> | null; photoSha256?: string | null }) =>
    profileOf(await db.userProfile.upsert({ where: { userId }, create: { userId, ...data }, update: data, select: SELECT }));

  return {
    async read(userId) {
      return profileOf(await db.userProfile.findUnique({ where: { userId }, select: SELECT }));
    },
    saveName: (userId, name) => save(userId, { name }),
    async savePhoto(userId, bytes) {
      const { jpeg, sha256 } = await makeProfilePhoto(bytes);
      return save(userId, { photo: new Uint8Array(jpeg), photoSha256: sha256 });
    },
    removePhoto: (userId) => save(userId, { photo: null, photoSha256: null }),
    async photo(userId, sha256) {
      const row = await db.userProfile.findFirst({ where: { userId, photoSha256: sha256 }, select: { photo: true } });
      return row?.photo ? Buffer.from(row.photo) : null;
    },
  };
}

// A name or a photo that cannot be saved, with a message safe to show (src/profile/routes.ts)
export class ProfileInputError extends Error {
  override name = "ProfileInputError";
}

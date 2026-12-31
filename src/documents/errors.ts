// A setting that cannot be saved, with a message safe to show (src/documents/settings-routes.ts). Apart from the module
// that reads the database, so the routes do not load it.
export class DocumentSettingsError extends Error {
  override name = "DocumentSettingsError";
}

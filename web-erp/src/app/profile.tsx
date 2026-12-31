import { createContext, type ReactNode, useContext } from "react";
import type { Profile } from "@/core/profile-api";
import { fetchProfile } from "./api";
import { type Loaded, useLoad } from "./use-load";

const ProfileContext = createContext<Loaded<Profile> | null>(null);

// The signed-in user's name and photo for the documents: the shell's menu shows the photo, «Мій акаунт» changes both, so
// one reading serves them. A failed one leaves the menu with the initials; the page says it.
export function ProfileProvider({ children }: { children: ReactNode }) {
  const profile = useLoad(fetchProfile);
  return <ProfileContext value={profile}>{children}</ProfileContext>;
}

export function useProfile(): Loaded<Profile> {
  const profile = useContext(ProfileContext);
  if (!profile) throw new Error("useProfile outside ProfileProvider");
  return profile;
}

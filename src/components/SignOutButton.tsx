"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { signOutAction } from "@/app/actions/auth";
import { removeDeviceAction } from "@/app/actions/push";
import { LOGIN_PATH, MFA_PATH } from "@/lib/auth/validate";
import { beforeSignOut } from "@/lib/auth/sign-out-local";
import { markSignedOut, watchSignOut } from "@/lib/auth/signout-sync";

const storage = () => {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
};

/**
 * Every page except /login needs a login, so the nav offers Sign out everywhere else. It is shown only to a login,
 * so it also watches for a sign-out in another tab: this tab then leaves for /login (lib/auth/signout-sync.ts).
 * Signing out first turns off this device's car alerts and clears what owner-only pages kept in this browser
 * (lib/auth/sign-out-local.ts).
 */
export function SignOutButton({ className }: { className?: string }) {
  const path = usePathname();
  useEffect(() => watchSignOut(window, Date.now(), () => window.location.replace(LOGIN_PATH)), []);
  if ([LOGIN_PATH, MFA_PATH].includes(path)) return null;
  return (
    <form
      action={async () => {
        await beforeSignOut({
          sw: "serviceWorker" in navigator ? navigator.serviceWorker : null,
          store: storage(),
          removeDevice: removeDeviceAction,
        }).catch(() => null);
        markSignedOut(storage());
        await signOutAction();
      }}
    >
      <button type="submit" className={`text-sm text-muted hover:text-foreground ${className ?? ""}`}>
        Sign out
      </button>
    </form>
  );
}

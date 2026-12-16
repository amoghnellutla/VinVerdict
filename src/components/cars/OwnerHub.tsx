import Link from "next/link";
import { connection } from "next/server";
import { Suspense, type ReactNode } from "react";
import { isOwnerOnlyPath, signupOpen } from "@/lib/auth/validate";
import { ownerAccount } from "@/lib/plan/entitlements";
import { OWNER_TABS, type OwnerTab } from "@/lib/routes";

/**
 * The header of the owner's "My cars" hub: one title for the whole area, what this tab is for, and the tabs
 * (Cars, Shortlist, Compare, Settings). Plain links, so every tab has its own address and works without JavaScript.
 */
export function OwnerHub({ active, description }: { active: OwnerTab; description: ReactNode }) {
  return (
    <div className="mb-8">
      <h1 className="text-3xl sm:text-[2.5rem]">My cars</h1>
      <nav aria-label="My cars" className="mt-5 border-b border-border">
        {/* Until sign-up opens every login is the owner: all tabs at once. After, the owner's own tabs come with the login check. */}
        <Suspense fallback={<Tabs active={active} owner={!signupOpen(process.env.OPEN_SIGNUP)} />}>
          <TabsForViewer active={active} />
        </Suspense>
      </nav>
      <p className="mt-4 max-w-2xl text-lg text-muted">{description}</p>
    </div>
  );
}

/** Auto search, Alerts and Settings are the owner's own tools (the proxy sends other logins away from them). */
async function TabsForViewer({ active }: { active: OwnerTab }) {
  // Request-time only: the login check reads the clock (Cache Components flags it while prerendering).
  await connection();
  return <Tabs active={active} owner={!!(await ownerAccount())} />;
}

function Tabs({ active, owner }: { active: OwnerTab; owner: boolean }) {
  return (
    <ul className="-mb-px flex gap-6 overflow-x-auto">
      {OWNER_TABS.filter((t) => owner || !isOwnerOnlyPath(t.href)).map((t) => {
        const on = t.href === active;
        return (
          <li key={t.href}>
            <Link
              href={t.href}
              aria-current={on ? "page" : undefined}
              className={`inline-block whitespace-nowrap border-b-2 pb-2.5 pt-1 text-[0.95rem] transition-colors ${on ? "border-accent font-semibold text-foreground" : "border-transparent text-muted hover:text-foreground"}`}
            >
              {t.label}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

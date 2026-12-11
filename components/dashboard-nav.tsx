import Link from "next/link";
import { auth, signOut } from "@/auth";
import { Button } from "@/components/ui/button";
import { DashboardNavLinks } from "@/components/dashboard-nav-links";
import { DEFAULT_LANGUAGE, t } from "@/lib/i18n";
import { getUserLanguage } from "@/lib/users";

/**
 * The bar every signed-in page carries.
 *
 * **It reads the language itself rather than being handed one.** Six pages
 * render this, and threading a prop through all of them would mean each one
 * fetching a setting it does not otherwise use — including the four that are
 * still English. It already asks who is signed in, so the account row is one
 * more question to something it was going to talk to anyway.
 *
 * **The bar says nothing about what anybody may buy.** The Plans link is shown to
 * everybody, because what a plan allows is worth reading whether or not the
 * purchase path is open; which accounts may actually start a checkout is decided
 * on that page and again in the action, not here.
 *
 * A session with no id cannot own a language, so the default answers instead —
 * without a query, and without a write.
 */
export async function DashboardNav() {
  const session = await auth();
  const userId = session?.user?.id;
  const language = userId ? await getUserLanguage(userId) : DEFAULT_LANGUAGE;
  const userName =
    session?.user?.name ?? session?.user?.email ?? t(language, "nav.signedIn");

  return (
    <header className="border-b border-border">
      {/* **Three links and an account name do not fit beside an account name on a phone.**
          Rather than hiding anything, the bar wraps: the brand and the account
          controls keep the first row, and the links drop to a second one below
          360px-ish. `order-last w-full` does that on small screens and is
          undone from `sm` up, so the desktop bar is the single row it has
          always been. Nothing is removed — sign out least of all. */}
      <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 sm:flex-nowrap sm:px-10 sm:py-4">
        {/* **The brand goes home, not to the landing page.** For a signed-in
            reader the marketing page is a redirect back into the product, so the
            logo pointing at it was a way out and straight back in. Home is what
            it means. */}
        <Link
          href="/dashboard"
          className="text-lg font-semibold tracking-tight"
        >
          Koqentra
        </Link>

        {/* **Web monitoring first, and Creator not in the bar at all.** The
            order is the whole of the hierarchy here — no link is styled as
            primary. Creator's new development is frozen and it is reached from
            Settings ("Other features"); its routes and access are unchanged.

            **"Monitors and tasks", not "Monitors".** The list behind the link
            also holds workers that are not web monitoring, and a label that
            called all of them monitors would describe a page it is not.

            **The links are a client component, and only the links.** They need
            the pathname to say which section the reader is standing on, and
            that is the one thing this server component cannot know. Everything
            else — who is signed in, their language, the sign-out action —
            stays here.

            **The words cross, not the dictionary.** Handing over a language
            would make the client call `t()`, which would pull both translation
            dictionaries — every string in the product — into the browser bundle
            of every signed-in page, to render three labels. The lookup happens
            here, where it already happens for sign out. */}
        <DashboardNavLinks
          workersLabel={t(language, "nav.workList")}
          plansLabel={t(language, "nav.plans")}
          settingsLabel={t(language, "nav.settings")}
        />

        <div className="ml-auto flex items-center gap-2 sm:gap-3">
          {/* Narrower before `sm`, so a long address cannot push sign out off
              the edge on a phone. */}
          <span className="max-w-[7rem] truncate text-sm text-muted-foreground sm:max-w-[12rem]">
            {userName}
          </span>
          <form
            action={async () => {
              "use server";
              await signOut({ redirectTo: "/" });
            }}
          >
            <Button type="submit" variant="ghost" size="sm">
              {t(language, "nav.signOut")}
            </Button>
          </form>
        </div>
      </div>
    </header>
  );
}

"use client";

import { Button } from "@pos/ui/components/button";
import { LogOut, QrCode } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { createContext, useContext, type ReactNode } from "react";
import { ThemeToggle } from "@/components/theme-toggle";
import { api } from "@/lib/api-client";

const CsrfContext = createContext<string>("");
/** The back-office session's CSRF token for changes. */
export const useAdminCsrf = () => useContext(CsrfContext);

/** Only what is built is listed (PROMPT_PHASE2: out-of-scope items are hidden). */
const NAV = [{ href: "/admin/qr", label: "Floor plan & QR", icon: QrCode }];

export function AdminShell({
  user,
  csrf,
  children,
}: {
  user: { name: string; role: string };
  csrf: string;
  children: ReactNode;
}) {
  const router = useRouter();
  const path = usePathname();
  const logOut = async () => {
    await api("/api/admin/auth/logout", { body: {}, csrf }).catch(() => undefined);
    router.replace("/admin/login");
    router.refresh();
  };
  return (
    <CsrfContext.Provider value={csrf}>
      <div className="flex min-h-dvh flex-col">
        <header className="border-brand bg-ink text-ink-foreground flex min-h-14 items-center gap-4 border-b-4 px-4 py-2 print:hidden">
          <span className="font-semibold">Back office</span>
          <nav className="flex gap-1">
            {NAV.map((n) => (
              <Link
                key={n.href}
                href={n.href}
                aria-current={path.startsWith(n.href) ? "page" : undefined}
                className="flex items-center gap-2 rounded-md px-3 py-1.5 text-sm aria-[current=page]:bg-white/20"
              >
                <n.icon className="size-4" aria-hidden /> {n.label}
              </Link>
            ))}
          </nav>
          <span className="ml-auto text-sm">
            {user.name} · <span className="capitalize">{user.role}</span>
          </span>
          <ThemeToggle />
          <Button variant="secondary" onClick={logOut}>
            <LogOut aria-hidden /> Log out
          </Button>
        </header>
        <main className="flex-1 p-6 print:p-0">{children}</main>
      </div>
    </CsrfContext.Provider>
  );
}

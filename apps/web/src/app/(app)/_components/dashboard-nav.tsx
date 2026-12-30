"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const LINKS = [
  { href: "/dashboard", label: "Mocks" },
  { href: "/dashboard/collections", label: "Collections" },
  { href: "/dashboard/settings", label: "Settings" },
] as const;

const isCurrent = (pathname: string, href: string) =>
  href === "/dashboard"
    ? pathname === href || pathname.startsWith("/dashboard/mocks/")
    : pathname.startsWith(href);

export const DashboardNav = () => {
  const pathname = usePathname();

  return (
    <nav aria-label="Dashboard" className="-mx-2 flex items-center gap-1 sm:mx-0">
      {LINKS.map(({ href, label }) => (
        <Link
          key={href}
          href={href}
          aria-current={isCurrent(pathname, href) ? "page" : undefined}
          className="text-muted-foreground hover:text-foreground aria-[current]:text-foreground focus-visible:ring-ring/50 rounded-md px-2 py-1 text-sm outline-none focus-visible:ring-3 aria-[current]:font-medium"
        >
          {label}
        </Link>
      ))}
    </nav>
  );
};

import { Link, useLocation } from "react-router-dom";
import { signOut, useSession } from "@/lib/auth-client";

const navLinks = [
  { href: "/dashboard", label: "Dashboard" },
];

export default function Nav() {
  const location = useLocation();
  const { data: session } = useSession();

  async function handleSignOut() {
    await signOut();
    window.location.href = "/";
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const isAdmin = (session?.user as any)?.role === "admin";

  return (
    <aside className="w-56 flex-shrink-0 bg-slate-800 text-white flex flex-col h-full">
      <div className="px-4 py-4 border-b border-slate-700">
        <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider">App Name</p>
      </div>

      <nav className="flex-1 px-2 py-4 space-y-1">
        {navLinks.map(({ href, label }) => {
          const active = location.pathname === href || location.pathname.startsWith(href + "/");
          return (
            <Link key={href} to={href}
              className={`flex items-center px-3 py-2 rounded-md text-sm font-medium transition-colors ${
                active ? "bg-slate-700 text-white" : "text-slate-300 hover:bg-slate-700 hover:text-white"
              }`}>
              {label}
            </Link>
          );
        })}

        {isAdmin && (
          <>
            <Link to="/users"
              className={`flex items-center px-3 py-2 rounded-md text-sm font-medium transition-colors ${
                location.pathname.startsWith("/users") ? "bg-slate-700 text-white" : "text-slate-300 hover:bg-slate-700 hover:text-white"
              }`}>
              User Admin
            </Link>
            <Link to="/admin/database"
              className={`flex items-center px-3 py-2 rounded-md text-sm font-medium transition-colors ${
                location.pathname.startsWith("/admin/database") ? "bg-slate-700 text-white" : "text-slate-300 hover:bg-slate-700 hover:text-white"
              }`}>
              Database Admin
            </Link>
          </>
        )}
      </nav>

      <div className="px-4 py-4 border-t border-slate-700">
        {session?.user && (
          <p className="text-xs text-slate-400 truncate mb-2">{session.user.email}</p>
        )}
        <button onClick={handleSignOut}
          className="w-full text-left px-3 py-2 rounded-md text-sm text-slate-300 hover:bg-slate-700 hover:text-white transition-colors">
          Sign out
        </button>
      </div>
    </aside>
  );
}

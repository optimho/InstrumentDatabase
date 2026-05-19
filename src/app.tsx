import { BrowserRouter, Routes, Route, Navigate, Outlet, useLocation } from "react-router-dom";
import { useSession } from "@/lib/auth-client";
import Nav from "@/components/Nav";
import LoginPage from "./pages/Login";
import RegisterPage from "./pages/Register";
import DashboardPage from "./pages/Dashboard";
import UsersPage from "./pages/Users";
import DatabaseAdminPage from "./pages/admin/Database";

function ProtectedLayout() {
  const { data: session, isPending } = useSession();
  const location = useLocation();

  if (isPending) return null;
  if (!session) return <Navigate to="/" state={{ from: location }} replace />;

  return (
    <div className="flex h-full">
      <Nav />
      <main className="flex-1 overflow-auto bg-slate-50">
        <Outlet />
      </main>
    </div>
  );
}

function AdminRoute() {
  const { data: session } = useSession();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  if ((session?.user as any)?.role !== "admin") return <Navigate to="/dashboard" replace />;
  return <Outlet />;
}

export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<LoginPage />} />
        <Route path="/register" element={<RegisterPage />} />
        <Route element={<ProtectedLayout />}>
          <Route path="/dashboard" element={<DashboardPage />} />
          <Route element={<AdminRoute />}>
            <Route path="/users" element={<UsersPage />} />
            <Route path="/admin/database" element={<DatabaseAdminPage />} />
          </Route>
        </Route>
      </Routes>
    </BrowserRouter>
  );
}

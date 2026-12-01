import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { useEffect } from 'react';
import { AppShell } from '../components/layout/AppShell.jsx';
import { RequireAuth } from '../features/auth/RouteGuards.jsx';
import { LoginPage } from '../features/auth/LoginPage.jsx';
import { DashboardPage } from '../features/dashboard/DashboardPage.jsx';
import { GatePage } from '../features/gate/GatePage.jsx';
import { MembersPage } from '../features/members/MembersPage.jsx';
import { MemberProfilePage } from '../features/members/MemberProfilePage.jsx';
import { ReportsPage } from '../features/placeholders/PhasePlaceholderPage.jsx';
import { RenewalsPage } from '../features/renewals/RenewalsPage.jsx';
import { PaymentsPage } from '../features/payments/PaymentsPage.jsx';
import { NotFoundPage } from '../features/NotFoundPage.jsx';
import { pageMetaFor } from '../lib/navigation.js';

/** Keep the document title in step with the route. */
function useDocumentTitle() {
  const location = useLocation();
  useEffect(() => {
    const meta = pageMetaFor(location.pathname);
    document.title = meta ? `${meta.title} · RE GYM` : 'RE GYM — Membership Manager';
  }, [location.pathname]);
}

/**
 * Routing table.
 *
 * Everything except /login is behind <RequireAuth>; the placeholder routes exist
 * so the navigation is honest about what is coming rather than hiding it.
 */
export function App() {
  useDocumentTitle();

  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />

      <Route
        element={
          <RequireAuth>
            <AppShell />
          </RequireAuth>
        }
      >
        <Route index element={<DashboardPage />} />
        <Route path="gate" element={<GatePage />} />
        <Route path="members" element={<MembersPage />} />
        <Route path="members/:id" element={<MemberProfilePage />} />
        <Route path="renewals" element={<RenewalsPage />} />
        <Route path="payments" element={<PaymentsPage />} />
        <Route path="reports" element={<ReportsPage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Route>

      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

import { Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from './auth';
import Layout from './components/Layout';
import { Spinner } from './components/ui';
import BlockersPage from './pages/BlockersPage';
import DashboardPage from './pages/DashboardPage';
import DeploymentsPage from './pages/DeploymentsPage';
import LoginPage from './pages/LoginPage';
import ReleaseDetailPage from './pages/ReleaseDetailPage';
import ReleasesPage from './pages/ReleasesPage';
import UsersPage from './pages/UsersPage';

export default function App() {
  const { user, loading } = useAuth();

  if (loading) {
    return (
      <div className="full-center">
        <Spinner size={40} label="Loading session" />
      </div>
    );
  }

  if (!user) {
    return (
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="*" element={<Navigate to="/login" replace />} />
      </Routes>
    );
  }

  return (
    <Layout>
      <Routes>
        <Route path="/" element={<DashboardPage />} />
        <Route path="/releases" element={<ReleasesPage />} />
        <Route path="/releases/:releaseId" element={<ReleaseDetailPage />} />
        <Route path="/blockers" element={<BlockersPage />} />
        <Route path="/deployments" element={<DeploymentsPage />} />
        <Route
          path="/users"
          element={user.role === 'admin' ? <UsersPage /> : <Navigate to="/" replace />}
        />
        <Route path="/login" element={<Navigate to="/" replace />} />
        <Route
          path="*"
          element={
            <div className="card empty-state">
              <h2>Page not found</h2>
              <p>The page you requested does not exist.</p>
            </div>
          }
        />
      </Routes>
    </Layout>
  );
}

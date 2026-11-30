import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import Layout from './components/Layout.jsx';
import { Spinner } from './components/ui.jsx';
import { AuthProvider, useAuth } from './context/AuthContext.jsx';
import Analyze from './pages/Analyze.jsx';
import AnalysisDetail from './pages/AnalysisDetail.jsx';
import Dashboard from './pages/Dashboard.jsx';
import Findings from './pages/Findings.jsx';
import History from './pages/History.jsx';
import Login from './pages/Login.jsx';
import NotFound from './pages/NotFound.jsx';
import Profile from './pages/Profile.jsx';
import Repositories from './pages/Repositories.jsx';
import RiskModel from './pages/RiskModel.jsx';
import Settings from './pages/Settings.jsx';

// In multi-user mode nothing is shown until the person has signed in.
function RequireAuth({ children }) {
  const { status } = useAuth();
  const location = useLocation();
  if (status === 'loading') return <div className="flex min-h-screen items-center justify-center"><Spinner label="Loading" /></div>;
  if (status === 'anonymous') return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  return children;
}

// Profile and repositories only exist when people sign in with GitHub.
function MultiUserOnly({ children }) {
  const { mode } = useAuth();
  return mode === 'github' ? children : <NotFound />;
}

export default function App() {
  return (
    <AuthProvider>
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route element={<RequireAuth><Layout /></RequireAuth>}>
          <Route index element={<Dashboard />} />
          <Route path="analyze" element={<Analyze />} />
          <Route path="findings" element={<Findings />} />
          <Route path="analyses/:id" element={<AnalysisDetail />} />
          <Route path="history" element={<History />} />
          <Route path="repositories" element={<MultiUserOnly><Repositories /></MultiUserOnly>} />
          <Route path="profile" element={<MultiUserOnly><Profile /></MultiUserOnly>} />
          <Route path="risk-model" element={<RiskModel />} />
          <Route path="settings" element={<Settings />} />
          <Route path="*" element={<NotFound />} />
        </Route>
      </Routes>
    </AuthProvider>
  );
}

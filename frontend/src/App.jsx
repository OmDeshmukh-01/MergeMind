import { useState } from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';
import { useAuth } from './context/AuthContext';
import { ToastProvider } from './components/ui';

import LandingPage from './pages/LandingPage';
import LoginPage from './pages/LoginPage';
import ProjectSetupPage from './pages/ProjectSetupPage';
import DashboardLayout from './pages/DashboardLayout';
import DashboardHome from './pages/DashboardHome';
import AddDocPage from './pages/AddDocPage';
import ArchitecturePage from './pages/ArchitecturePage';
import AllPRsPage from './pages/AllPRsPage';
import PRDetailPage from './pages/PRDetailPage';
import ProjectsPage from './pages/ProjectsPage';
import AssistantPage from './pages/AssistantPage';
import SettingsPage from './pages/SettingsPage';

function ProtectedRoute({ children }) {
  const { isAuthenticated } = useAuth();
  return isAuthenticated ? children : <Navigate to="/login" replace />;
}

function GuestRoute({ children }) {
  const { isAuthenticated } = useAuth();
  const [wasAuthenticated] = useState(isAuthenticated);
  return wasAuthenticated ? <Navigate to="/dashboard" replace /> : children;
}

export default function App() {
  return (
    <ToastProvider>
      <Routes>
        <Route path="/" element={<LandingPage />} />

        <Route
          path="/login"
          element={
            <GuestRoute>
              <LoginPage mode="login" />
            </GuestRoute>
          }
        />
        <Route
          path="/register"
          element={
            <GuestRoute>
              <LoginPage mode="register" />
            </GuestRoute>
          }
        />

        <Route
          path="/setup"
          element={
            <ProtectedRoute>
              <ProjectSetupPage />
            </ProtectedRoute>
          }
        />

        <Route
          path="/dashboard"
          element={
            <ProtectedRoute>
              <DashboardLayout />
            </ProtectedRoute>
          }
        >
          <Route index element={<DashboardHome />} />
          <Route path="projects" element={<ProjectsPage />} />
          <Route path="add-doc" element={<AddDocPage />} />
          <Route path="architecture" element={<ArchitecturePage />} />
          <Route path="all-prs" element={<AllPRsPage />} />
          <Route path="pr/:prNumber" element={<PRDetailPage />} />
          <Route path="assistant" element={<AssistantPage />} />
          <Route path="settings" element={<SettingsPage />} />
        </Route>

        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </ToastProvider>
  );
}

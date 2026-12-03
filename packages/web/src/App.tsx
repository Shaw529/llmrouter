import { Navigate, Route, Routes } from 'react-router-dom';
import AppLayout from './components/AppLayout';
import RequireAuth from './components/RequireAuth';
import Dashboard from './pages/Dashboard';
import Users from './pages/Users';
import UserUsage from './pages/UserUsage';
import Keys from './pages/Keys';
import Models from './pages/Models';
import Backends from './pages/Backends';

export default function App() {
  return (
    <Routes>
      <Route element={<RequireAuth />}>
        <Route element={<AppLayout />}>
          <Route path="/" element={<Navigate to="/dashboard" replace />} />
          <Route path="/dashboard" element={<Dashboard />} />
          <Route path="/users" element={<Users />} />
          <Route path="/users/:id/usage" element={<UserUsage />} />
          <Route path="/keys" element={<Keys />} />
          <Route path="/models" element={<Models />} />
          <Route path="/backends" element={<Backends />} />
        </Route>
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
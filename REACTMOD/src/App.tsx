import { BookOpen, ClipboardList, Database, FileHeart, FileText, FlaskConical, GraduationCap, LayoutGrid, LineChart, MessageSquare, Server, Settings, Shield, Stethoscope, Target, UserCog, Users } from 'lucide-react';
import { lazy, Suspense, type ReactNode } from 'react';
import { createBrowserRouter, Navigate, RouterProvider, type RouteObject } from 'react-router-dom';
import { DashboardLayout, type NavGroup } from './components/DashboardLayout';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AccountPage, DemoOnly } from './components/ModeGates';
import { AuthProvider, RequireRole } from './lib/auth';
import { APP_MODE } from './lib/config';
import { ThemeProvider } from './lib/theme';
import { AppHome, Misconfigured, PendingVerification, ResetPassword } from './pages/AccountPages';
import Landing from './pages/Landing';
import Login from './pages/Login';
import NotFound from './pages/NotFound';
import Signup from './pages/Signup';

const LIVE = APP_MODE === 'live';

const Patient = {
  Overview: lazy(() => import('./pages/patient/PatientPages').then((m) => ({ default: m.PatientOverview }))),
  Assistant: lazy(() => import('./pages/patient/PatientPages').then((m) => ({ default: m.PatientAssistant }))),
  Career: lazy(() => import('./pages/patient/PatientPages').then((m) => ({ default: m.PatientCareer }))),
};
const Pro = {
  Overview: lazy(() => import('./pages/pro/ProPages').then((m) => ({ default: m.ProOverview }))),
  Queue: lazy(() => import('./pages/pro/ProPages').then((m) => ({ default: m.ProQueue }))),
  Patients: lazy(() => import('./pages/pro/ProPages').then((m) => ({ default: m.ProPatients }))),
  Research: lazy(() => import('./pages/pro/ProPages').then((m) => ({ default: m.ProResearch }))),
  Students: lazy(() => import('./pages/pro/ProPages').then((m) => ({ default: m.ProStudents }))),
  LabReview: lazy(() => import('./pages/pro/LabReview').then((m) => ({ default: m.ProLabReview }))),
  WorkQueue: lazy(() => import('./pages/pro/WorkQueue').then((m) => ({ default: m.ProWorkQueue }))),
};
const Shared = {
  MyResults: lazy(() => import('./pages/patient/MyResults').then((m) => ({ default: m.MyResults }))),
  LearningHub: lazy(() => import('./pages/learning/LearningHub').then((m) => ({ default: m.LearningHub }))),
  LiveHealth: lazy(() => import('./pages/admin/LiveHealth').then((m) => ({ default: m.LiveHealth }))),
};
const Admin = {
  Overview: lazy(() => import('./pages/admin/AdminPages').then((m) => ({ default: m.AdminOverview }))),
  Users: lazy(() => import('./pages/admin/AdminPages').then((m) => ({ default: m.AdminUsers }))),
  LiveUsers: lazy(() => import('./pages/admin/LiveAdmin').then((m) => ({ default: m.LiveAdminUsers }))),
  Analytics: lazy(() => import('./pages/admin/AdminPages').then((m) => ({ default: m.AdminAnalytics }))),
  Diagnostics: lazy(() => import('./pages/admin/AdminPages').then((m) => ({ default: m.AdminDiagnostics }))),
  Content: lazy(() => import('./pages/admin/AdminPages').then((m) => ({ default: m.AdminContent }))),
  Settings: lazy(() => import('./pages/admin/AdminPages').then((m) => ({ default: m.AdminSettings }))),
  Health: lazy(() => import('./pages/admin/AdminPages').then((m) => ({ default: m.AdminHealth }))),
};

const demo = (name: string, el: ReactNode) => <DemoOnly name={name}>{el}</DemoOnly>;

// ---------------------------------------------------------------- navigation per mode

const patientNav: NavGroup[] = LIVE
  ? [
      { heading: 'My portal', items: [{ to: '/patient/results', label: 'My results', icon: FileHeart }, { to: '/patient', label: 'My account', icon: UserCog, end: true }] },
      { heading: 'Education', items: [{ to: '/patient/learning', label: 'Learning Hub', icon: BookOpen, roles: ['student'] }] },
    ]
  : [
      { heading: 'My portal', items: [{ to: '/patient', label: 'Overview', icon: LayoutGrid, end: true }, { to: '/patient/results', label: 'My results', icon: FileHeart }, { to: '/patient/assistant', label: 'Aether AI', icon: MessageSquare }] },
      { heading: 'Education & growth', items: [{ to: '/patient/learning', label: 'Learning Hub', icon: BookOpen }, { to: '/patient/career', label: 'Career Match', icon: Target }] },
    ];
const proNav: NavGroup[] = LIVE
  ? [
      { heading: 'Clinical', items: [{ to: '/pro/queue', label: 'Work queue', icon: ClipboardList }, { to: '/pro/lab-review', label: 'Lab review', icon: FlaskConical }] },
      { heading: 'Teaching', items: [{ to: '/pro/learning', label: 'Learning Hub', icon: BookOpen }, { to: '/pro/account', label: 'My account', icon: UserCog }] },
    ]
  : [
      { heading: 'Clinical', items: [{ to: '/pro', label: 'Overview', icon: LayoutGrid, end: true }, { to: '/pro/work', label: 'Work queue', icon: ClipboardList }, { to: '/pro/lab-review', label: 'Lab review', icon: FlaskConical }, { to: '/pro/queue', label: 'AI queue', icon: Stethoscope }, { to: '/pro/patients', label: 'Patients', icon: Users }] },
      { heading: 'Research & teaching', items: [{ to: '/pro/learning', label: 'Learning Hub', icon: BookOpen }, { to: '/pro/research', label: 'Research hub', icon: Database }, { to: '/pro/students', label: 'Mentorship', icon: GraduationCap }] },
    ];
const adminNav: NavGroup[] = LIVE
  ? [{ heading: 'Platform', items: [{ to: '/admin/users', label: 'Users & labs', icon: Users }, { to: '/admin/health', label: 'Server health', icon: Server }, { to: '/admin/account', label: 'My account', icon: UserCog }] }]
  : [
      { heading: 'Platform', items: [{ to: '/admin', label: 'Dashboard', icon: LayoutGrid, end: true }, { to: '/admin/users', label: 'Users', icon: Users }, { to: '/admin/analytics', label: 'Analytics', icon: LineChart }] },
      { heading: 'Operations', items: [{ to: '/admin/diagnostics', label: 'Diagnostics', icon: Shield }, { to: '/admin/health', label: 'Server health', icon: Server }, { to: '/admin/content', label: 'Content', icon: FileText }, { to: '/admin/settings', label: 'Settings', icon: Settings }] },
    ];

// ---------------------------------------------------------------- routes

const routes: RouteObject[] = [
  { path: '/', element: <Landing /> },
  { path: '/login', element: <Login /> },
  { path: '/signup', element: <Signup /> },
  { path: '/app', element: <AppHome /> },
  { path: '/pending', element: <PendingVerification /> },
  { path: '/reset-password', element: <ResetPassword /> },
  {
    path: '/patient',
    element: <RequireRole roles={['patient', 'student']}><DashboardLayout nav={patientNav} roleLabel="Patient / Student" /></RequireRole>,
    children: [
      { index: true, element: LIVE ? <AccountPage /> : <Patient.Overview /> },
      { path: 'results', element: <Shared.MyResults /> },
      { path: 'assistant', element: demo('Aether AI', <Patient.Assistant />) },
      { path: 'learning', element: <Shared.LearningHub /> },
      { path: 'career', element: demo('Career Match', <Patient.Career />) },
    ],
  },
  {
    path: '/pro',
    element: <RequireRole roles={['professional']}><DashboardLayout nav={proNav} roleLabel="Medical professional" /></RequireRole>,
    children: [
      { index: true, element: LIVE ? <Navigate to="/pro/queue" replace /> : <Pro.Overview /> },
      { path: 'work', element: <Pro.WorkQueue /> },
      { path: 'learning', element: <Shared.LearningHub /> },
      { path: 'lab-review', element: <Pro.LabReview /> },
      { path: 'account', element: <AccountPage /> },
      { path: 'queue', element: LIVE ? <Pro.WorkQueue /> : <Pro.Queue /> },
      { path: 'patients', element: demo('Patient directory', <Pro.Patients />) },
      { path: 'research', element: demo('Research hub', <Pro.Research />) },
      { path: 'students', element: demo('Mentorship', <Pro.Students />) },
    ],
  },
  {
    path: '/admin',
    element: <RequireRole roles={['admin']}><DashboardLayout nav={adminNav} roleLabel="System operator" /></RequireRole>,
    children: [
      { index: true, element: LIVE ? <Navigate to="/admin/users" replace /> : <Admin.Overview /> },
      { path: 'users', element: LIVE ? <Admin.LiveUsers /> : <Admin.Users /> },
      { path: 'account', element: <AccountPage /> },
      { path: 'analytics', element: demo('Analytics', <Admin.Analytics />) },
      { path: 'diagnostics', element: demo('Diagnostics', <Admin.Diagnostics />) },
      { path: 'content', element: demo('Content', <Admin.Content />) },
      { path: 'settings', element: demo('Settings', <Admin.Settings />) },
      { path: 'health', element: LIVE ? <Shared.LiveHealth /> : <Admin.Health /> },
    ],
  },
  { path: '*', element: <NotFound /> },
];

const router = createBrowserRouter(APP_MODE === 'misconfigured' ? [{ path: '*', element: <Misconfigured /> }] : routes);

export default function App() {
  return (
    <ErrorBoundary>
    <ThemeProvider>
      <AuthProvider>
        <Suspense fallback={<div className="p-8 text-sm text-slate-500">Loading…</div>}>
          <RouterProvider router={router} />
        </Suspense>
      </AuthProvider>
    </ThemeProvider>
    </ErrorBoundary>
  );
}

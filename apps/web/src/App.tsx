import { Suspense, lazy, type ReactNode } from 'react';
import { BrowserRouter, Link, Navigate, Route, Routes, useLocation } from 'react-router';
import { Incident, Landing, LockScreen, Login, Setup } from './auth/pages.tsx';
import { Prompts } from './auth/prompts.tsx';
import { useSession } from './lib/session.tsx';
import { Guard, Notice, Overlays, Spinner } from './ui/kit.tsx';

const Till = lazy(() => import('./till/index.tsx'));
const Admin = lazy(() => import('./admin/index.tsx'));

function Gate({ admin, children }: { admin?: boolean; children: ReactNode }) {
  const { state, me, error, reload } = useSession(); const at = useLocation();
  if (state === 'loading') return <Spinner />; if (state === 'failed') return <Incident error={error!} retry={() => void reload()} />;
  if (!me) return <Navigate to={`/${admin ? 'admin' : 'cashier'}/login?next=${encodeURIComponent(at.pathname + at.search)}`} replace />;
  if (admin && me.user.role !== 'ADMIN') return <main className="mx-auto max-w-lg p-6"><Notice tone="warn" title="This area is for admins" actions={<Link className="btn" to="/cashier">Go to the till</Link>}>You are signed in as {me.user.name}, a cashier.</Notice></main>;
  return <>{children}{me.locked && <LockScreen />}</>;
}
export function App() {
  return (
    <BrowserRouter>
      <Prompts>
        <Suspense fallback={<Spinner />}><Guard at="all">
          <Routes>
            <Route path="/" element={<Landing />} />
            <Route path="/setup" element={<Setup />} />
            <Route path="/cashier/login" element={<Login />} />
            <Route path="/admin/login" element={<Login admin />} />
            <Route path="/cashier/*" element={<Gate><Till /></Gate>} />
            <Route path="/admin/*" element={<Gate admin><Admin /></Gate>} />
            <Route path="*" element={<main className="mx-auto max-w-lg p-6"><Notice title="This page does not exist" actions={<Link className="btn" to="/">Go to the start</Link>} /></main>} />
          </Routes></Guard>
        </Suspense>
      </Prompts>
      <Overlays />
    </BrowserRouter>
  );
}

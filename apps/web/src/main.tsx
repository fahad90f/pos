import { plainMessages } from '@pos/contracts';
import { QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { client } from './lib/query.ts';
import { SessionProvider } from './lib/session.tsx';
import './styles.css';

plainMessages();
createRoot(document.getElementById('root')!).render(<StrictMode><QueryClientProvider client={client}><SessionProvider><App /></SessionProvider></QueryClientProvider></StrictMode>);

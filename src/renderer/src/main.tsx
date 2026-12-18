import { QueryClientProvider } from '@tanstack/react-query';
import { createRoot } from 'react-dom/client';
import './index.css';
import { App } from './App';
import { qc } from './lib/queries';
import { listen } from './lib/store';
import { locale } from '../../shared/i18n.ts';

document.documentElement.lang = locale(); // leitores de tela pronunciam no idioma certo
listen();
createRoot(document.getElementById('root')!).render(<QueryClientProvider client={qc}><App /></QueryClientProvider>);

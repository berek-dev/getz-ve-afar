import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles.css';
import { App } from './App.tsx';
import { QuotePublicPage } from './pages/QuotePublicPage.tsx';
import { ModelPublicPage } from './pages/ModelPublicPage.tsx';

const root = document.getElementById('root');
if (!root) throw new Error('#root missing');

// Public pages (no login): /q/<token> the client's quote, /m/<token> an idea's 3D model. Everything else is Yaal's app.
const quoteMatch = window.location.pathname.match(/^\/q\/([A-Za-z0-9_-]+)\/?$/);
const modelMatch = window.location.pathname.match(/^\/m\/([A-Za-z0-9_-]+)\/?$/);

createRoot(root).render(
  <StrictMode>
    {quoteMatch?.[1] ? <QuotePublicPage token={quoteMatch[1]} /> : modelMatch?.[1] ? <ModelPublicPage token={modelMatch[1]} /> : <App />}
  </StrictMode>,
);

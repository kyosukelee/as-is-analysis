import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { DEMO } from './lib/mode';
import { DemoBanner } from './screens/DemoLogin';
import './styles.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {DEMO && <DemoBanner />}
    <App />
  </StrictMode>,
);

import { createRoot } from 'react-dom/client';
import App from './App';
import { ErrorBoundary } from './components/ErrorBoundary';
import { initNames } from './state/names';
import './styles.css';

initNames();

createRoot(document.getElementById('root')!).render(<ErrorBoundary><App /></ErrorBoundary>);

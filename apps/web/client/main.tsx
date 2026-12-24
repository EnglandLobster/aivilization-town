import { createRoot } from 'react-dom/client';
import './base.css';
import CountyApp from './society/atlas/county/CountyApp';

const root = document.getElementById('root');
if (!root) throw new Error('The application root is missing');
createRoot(root).render(<CountyApp />);

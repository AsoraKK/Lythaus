import React from 'react';
import ReactDOM from 'react-dom/client';
import AdminAccessGate from './components/AdminAccessGate.jsx';
import Flags from './pages/Flags.jsx';
import './styles/tokens.css';
import './styles.css';
import './owner-check.css';

ReactDOM.createRoot(document.getElementById('root')).render(
  <div className="owner-check">
    <header className="panel-header owner-header">
      <strong>Lythaus · Admin</strong>
      <span>Private owner session</span>
    </header>
    <AdminAccessGate>
      <main><Flags readOnly /></main>
    </AdminAccessGate>
  </div>
);

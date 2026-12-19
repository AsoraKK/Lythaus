import React from 'react';
import ReactDOM from 'react-dom/client';
import AdminAccessGate from './components/AdminAccessGate.jsx';
import Flags from './pages/Flags.jsx';
import './styles/tokens.css';
import './styles.css';

ReactDOM.createRoot(document.getElementById('root')).render(
  <main className="main">
    <header className="panel-header">
      <strong>Lythaus · Admin</strong>
      <span>Private owner session</span>
    </header>
    <AdminAccessGate>
      <Flags readOnly />
    </AdminAccessGate>
  </main>
);

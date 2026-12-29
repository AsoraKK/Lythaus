import { NavLink } from 'react-router-dom';
import { supportFeedbackEnabled } from '../support-feedback-config.js';

function Nav() {
  const members = import.meta.env.VITE_INVITATIONS_ONLY === 'true';
  const waitlist = { to: '/waitlist', label: 'Waitlist' };
  const links = [
    ...(members ? [waitlist] : []),
    { to: members ? '/overview' : '/', label: 'Overview', end: true },
    { to: '/flags', label: 'Flags' },
    { to: '/appeals', label: 'Appeals' },
    { to: '/accounts', label: 'Accounts' },
    ...(!members ? [waitlist] : []),
    { to: '/audit', label: 'Audit' }
  ];
  if (supportFeedbackEnabled()) links.splice(5, 0, { to: '/support', label: 'Support' });
  if (import.meta.env.VITE_COMPANY_ACCOUNTS_ENABLED === 'true') links.push({to:'/companies',label:'Companies'});

  return (
    <header className="nav">
      <div className="brand">
        <img className="brand-logo brand-logo--dark" src="/brand/lythaus-v1/lythaus-wordmark-white.5ba0451347e2.svg" alt="Lythaus" width="115" height="32" />
        <img className="brand-logo brand-logo--light" src="/brand/lythaus-v1/lythaus-wordmark-black.e450176663e0.svg" alt="Lythaus" width="115" height="32" />
        <span className="brand-sub">Control Panel</span>
      </div>
      <nav className="nav-links">
        {links.map((link) => (
          <NavLink
            key={link.to}
            to={link.to}
            end={link.end}
            className={({ isActive }) =>
              isActive ? 'nav-link active' : 'nav-link'
            }
          >
            {link.label}
          </NavLink>
        ))}
      </nav>
      <div className="nav-meta">Admin</div>
    </header>
  );
}

export default Nav;

import React from 'react';
import { Link } from 'react-router-dom';

export default function Topbar({ onMenuClick, menuOpen = false }) {
  return (
    <div className="portal-topbar" style={{
      background: 'rgba(255,255,255,0.62)',
      backdropFilter: 'blur(18px) saturate(1.15)',
      WebkitBackdropFilter: 'blur(18px) saturate(1.15)',
      height: 72,
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      borderBottom: '1px solid rgba(255,255,255,0.85)',
      flexShrink: 0,
      zIndex: 100,
      position: 'relative',
      padding: '0 var(--pad-card)',
    }}>
      {onMenuClick && (
        <button
          type="button"
          className="topbar-menu-btn"
          aria-label={menuOpen ? 'Close menu' : 'Open menu'}
          aria-expanded={menuOpen}
          onClick={onMenuClick}
        >
          <span className="topbar-menu-icon" aria-hidden="true">
            <span /><span /><span />
          </span>
        </button>
      )}
      <Link to="/" className="brand-lockup topbar-lockup" aria-label="Peterson Acquisitions">
        <img src="/phoenix-icon.svg" alt="" width="64" height="74" />
        <span className="brand-lockup-name">PETERSON ACQUISITIONS</span>
      </Link>
    </div>
  );
}

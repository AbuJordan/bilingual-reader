if (typeof window !== 'undefined' && typeof window.global === 'undefined') {
  window.global = window;
}

import React, { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { Capacitor } from '@capacitor/core'
import './index.css'
import App from './App.jsx'
import { installGlobalCrashHandlers, reportCrash } from './services/CrashReportService'

installGlobalCrashHandlers();

// Native Capacitor apps bundle all assets locally; never allow a PWA Service Worker to hijack or cache stale builds.
if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  const isNative = typeof Capacitor !== 'undefined' && Boolean(Capacitor.isNativePlatform?.());
  if (isNative) {
    navigator.serviceWorker.getRegistrations().then((regs) => {
      regs.forEach((reg) => reg.unregister().catch(() => {}));
    }).catch(() => {});
    if ('caches' in window) {
      caches.keys().then((keys) => {
        keys.forEach((key) => caches.delete(key).catch(() => {}));
      }).catch(() => {});
    }
  } else {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {});
    });
  }
}

class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null, copied: false, showBox: false, reportSent: false };
  }
  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }
  componentDidCatch(error, errorInfo) {
    console.error("CRASH DETECTED:", error, errorInfo);
    const sent = reportCrash(error, {
      errorType: 'react_error_boundary',
      componentStack: errorInfo?.componentStack || '',
    });
    if (sent) {
      this.setState({ reportSent: true });
    }
  }
  handleCopy = () => {
    const errorText = `${this.state.error?.toString()}\n\nStack:\n${this.state.error?.stack}`;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(errorText);
      }
    } catch (e) {}

    try {
      const textarea = document.createElement("textarea");
      textarea.value = errorText;
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand("copy");
      document.body.removeChild(textarea);
    } catch (e) {}

    this.setState({ copied: true, showBox: true });
    setTimeout(() => this.setState({ copied: false }), 3000);
  };
  render() {
    if (this.state.hasError) {
      const fullErrorText = `${this.state.error?.toString()}\n\nStack:\n${this.state.error?.stack}`;
      return (
        <div style={{ padding: '24px', backgroundColor: '#0b0f19', color: '#ff4d4d', minHeight: '100vh', fontFamily: 'sans-serif', userSelect: 'text', WebkitUserSelect: 'text' }}>
          <h2 style={{ color: '#00f2fe', marginTop: 0 }}>App Render Crash</h2>
          {this.state.reportSent && (
            <p style={{ color: '#10b981', fontSize: '13px', margin: '0 0 12px 0' }}>
              ✓ Crash report sent automatically to BilingualEdition support.
            </p>
          )}
          <p style={{ color: '#ffffff', fontSize: '16px', fontWeight: 'bold' }}>{this.state.error?.toString()}</p>
          
          <pre style={{ color: '#9ca3af', fontSize: '12px', overflowX: 'auto', backgroundColor: '#111827', padding: '12px', borderRadius: '8px', border: '1px solid rgba(255, 255, 255, 0.1)', userSelect: 'text', WebkitUserSelect: 'text' }}>
            {this.state.error?.stack}
          </pre>

          {this.state.showBox && (
            <div style={{ marginTop: '16px' }}>
              <label style={{ color: '#10b981', fontWeight: 'bold', fontSize: '13px', display: 'block', marginBottom: '6px' }}>
                ✓ Text selected below! Tap & Hold to Copy if Clipboard API is restricted:
              </label>
              <textarea
                readOnly
                value={fullErrorText}
                onClick={(e) => e.target.select()}
                style={{ width: '100%', height: '120px', backgroundColor: '#1f2937', color: '#00f2fe', border: '1px solid #10b981', borderRadius: '8px', padding: '8px', fontSize: '12px' }}
              />
            </div>
          )}

          <div style={{ display: 'flex', gap: '12px', marginTop: '20px' }}>
            <button 
              onClick={this.handleCopy} 
              style={{ padding: '12px 20px', backgroundColor: this.state.copied ? '#10b981' : '#7c3aed', color: '#fff', border: 'none', borderRadius: '8px', cursor: 'pointer', fontWeight: 'bold' }}
            >
              {this.state.copied ? '✓ Copied & Selected!' : '📋 Copy Error Details'}
            </button>
            <button 
              onClick={() => window.location.reload()} 
              style={{ padding: '12px 20px', backgroundColor: '#00f2fe', color: '#0b0f19', border: 'none', borderRadius: '8px', cursor: 'pointer', fontWeight: 'bold' }}
            >
              🔄 Reload App
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
)

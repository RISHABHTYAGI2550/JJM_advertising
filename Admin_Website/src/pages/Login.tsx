import React, { useState, useRef } from 'react';
import { ShieldCheck, Lock, Mail, KeyRound, ArrowRight, AlertCircle, Eye, EyeOff } from 'lucide-react';
import { api, setAdminToken, setStoredAuthUser } from '../services/api';
import { AuthUser } from '../types';
import { normalizePermissions } from '../utils/permissions';

interface LoginProps {
  onLoginSuccess: (user?: AuthUser) => void;
}

export const Login: React.FC<LoginProps> = ({ onLoginSuccess }) => {
  const [step, setStep] = useState<'credentials' | 'pin'>('credentials');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [pin, setPin] = useState(['', '', '', '', '', '']);
  const [showPin, setShowPin] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const pinRefs = [
    useRef<HTMLInputElement>(null),
    useRef<HTMLInputElement>(null),
    useRef<HTMLInputElement>(null),
    useRef<HTMLInputElement>(null),
    useRef<HTMLInputElement>(null),
    useRef<HTMLInputElement>(null),
  ];

  const completeSessionLogin = (data: any) => {
    setAdminToken(data.token);
    const rawUser = data.user as AuthUser | undefined;
    if (rawUser) {
      const normalizedUser: AuthUser = {
        ...rawUser,
        permissions: normalizePermissions(rawUser.permissions),
      };
      setStoredAuthUser(normalizedUser);
      onLoginSuccess(normalizedUser);
    } else {
      localStorage.setItem('jjm_auth_user', data.email || email.trim());
      onLoginSuccess();
    }
  };

  const handleCredentialsSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const trimmedEmail = email.trim();
    const trimmedPassword = password.trim();
    if (!trimmedEmail || !trimmedPassword) {
      setError('Please enter your email and password.');
      return;
    }

    setLoading(true);
    try {
      const res = await api.post('/auth/login', {
        email: trimmedEmail,
        password: trimmedPassword,
      });

      if (res.data?.requiresPin) {
        setStep('pin');
        setTimeout(() => {
          pinRefs[0].current?.focus();
        }, 100);
        return;
      }

      if (res.data?.success && res.data?.token) {
        completeSessionLogin(res.data);
      } else {
        setError(res.data?.message || 'Authentication failed. Please try again.');
      }
    } catch (err: any) {
      const msg = !err.response
        ? 'Unable to reach the authentication server. Please check your connection and try again.'
        : err.response?.data?.message || 'Invalid credentials. Access denied.';
      setError(msg);
    } finally {
      setLoading(false);
    }
  };

  const handlePinChange = (index: number, value: string) => {
    if (!/^\d*$/.test(value)) return;
    const newPin = [...pin];
    newPin[index] = value.slice(-1);
    setPin(newPin);
    if (value && index < 5) {
      pinRefs[index + 1].current?.focus();
    }
    const fullPin = newPin.join('');
    if (fullPin.length === 6) {
      verifyPin(fullPin);
    }
  };

  const handlePinKeyDown = (index: number, e: React.KeyboardEvent) => {
    if (e.key === 'Backspace' && !pin[index] && index > 0) {
      pinRefs[index - 1].current?.focus();
    }
  };

  const verifyPin = async (fullPin: string) => {
    setError(null);
    setLoading(true);
    try {
      const res = await api.post('/auth/login', {
        email: email.trim(),
        password: password.trim(),
        pin: fullPin,
      });
      if (res.data?.success && res.data?.token) {
        completeSessionLogin(res.data);
      } else {
        setError(res.data?.message || 'Authentication failed. Please try again.');
        setPin(['', '', '', '', '', '']);
        pinRefs[0].current?.focus();
      }
    } catch (err: any) {
      const msg = !err.response
        ? 'Unable to reach the authentication server. Please check your connection and try again.'
        : err.response?.data?.message || 'Invalid credentials or PIN. Access denied.';
      setError(msg);
      setPin(['', '', '', '', '', '']);
      pinRefs[0].current?.focus();
    } finally {
      setLoading(false);
    }
  };

  const handleManualPinSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const fullPin = pin.join('');
    if (fullPin.length === 6) verifyPin(fullPin);
  };

  return (
    <div
      style={{
        minHeight: '100vh',
        backgroundColor: 'var(--bg-main)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '24px',
      }}
    >
      <div
        className="card"
        style={{
          width: '100%',
          maxWidth: '440px',
          padding: '36px 32px',
          boxShadow: 'var(--shadow-modal)',
        }}
      >
        {/* Brand Header */}
        <div style={{ textAlign: 'center', marginBottom: '28px' }}>
          <div
            style={{
              width: '64px',
              height: '64px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              margin: '0 auto 14px',
            }}
          >
            <img src="/logo.png" alt="JJM Logo" style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
          </div>
          <h1 style={{ fontSize: '20px', fontWeight: 700, color: 'var(--dark)' }}>
            JJM Hospital Kashipur
          </h1>
          <p style={{ fontSize: '13px', color: 'var(--primary)', fontWeight: 600, marginTop: '2px' }}>
            Central Signage & Queue Control Plane
          </p>
        </div>

        {error && (
          <div
            style={{
              padding: '12px',
              borderRadius: 'var(--radius-sm)',
              backgroundColor: 'var(--danger-subtle)',
              border: '1px solid #F8C8CB',
              color: 'var(--danger)',
              fontSize: '12px',
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              marginBottom: '20px',
            }}
          >
            <AlertCircle size={16} />
            <span>{error}</span>
          </div>
        )}

        {/* Step 1: Email & Password (Super Admin proceeds to PIN; Sub-Users sign in directly) */}
        {step === 'credentials' ? (
          <form onSubmit={handleCredentialsSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
            <div className="form-group" style={{ marginBottom: 0 }}>
              <label className="form-label">Email Address</label>
              <div style={{ position: 'relative' }}>
                <input
                  type="email"
                  className="form-input"
                  style={{ paddingLeft: '36px' }}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="user@hospital.com"
                  required
                  autoFocus
                  autoComplete="email"
                />
                <Mail size={16} color="var(--text-muted)" style={{ position: 'absolute', left: '12px', top: '12px' }} />
              </div>
            </div>

            <div className="form-group" style={{ marginBottom: 0 }}>
              <label className="form-label">Password</label>
              <div style={{ position: 'relative' }}>
                <input
                  type={showPassword ? 'text' : 'password'}
                  className="form-input"
                  style={{ paddingLeft: '36px', paddingRight: '38px' }}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  required
                  autoComplete="current-password"
                />
                <Lock size={16} color="var(--text-muted)" style={{ position: 'absolute', left: '12px', top: '12px' }} />
                <button
                  type="button"
                  tabIndex={-1}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  aria-pressed={showPassword}
                  style={{
                    position: 'absolute',
                    right: '10px',
                    top: '9px',
                    background: 'none',
                    border: 'none',
                    cursor: 'pointer',
                    color: 'var(--text-secondary)',
                    padding: '2px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              className="btn btn-primary btn-lg"
              disabled={loading}
              style={{ width: '100%', marginTop: '8px' }}
            >
              <span>{loading ? 'Signing In...' : 'Sign In'}</span>
              <ArrowRight size={16} />
            </button>
          </form>
        ) : (
          /* Step 2: 6-Digit Security PIN */
          <form onSubmit={handleManualPinSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '18px' }}>
            <div style={{ textAlign: 'center' }}>
              <div
                style={{
                  width: '38px',
                  height: '38px',
                  borderRadius: '50%',
                  backgroundColor: 'var(--primary-subtle)',
                  color: 'var(--primary)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  margin: '0 auto 8px',
                }}
              >
                <KeyRound size={20} />
              </div>
              <div style={{ fontSize: '14px', fontWeight: 600, color: 'var(--dark)' }}>
                Security PIN Verification
              </div>
              <div style={{ fontSize: '12px', color: 'var(--text-secondary)', marginTop: '2px' }}>
                Enter the authorized 6-digit administrative security PIN
              </div>
            </div>

            <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: '8px' }}>
              {pin.map((digit, index) => (
                <input
                  key={index}
                  ref={pinRefs[index]}
                  type={showPin ? 'text' : 'password'}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={1}
                  aria-label={`Security PIN digit ${index + 1}`}
                  value={digit}
                  onChange={(e) => handlePinChange(index, e.target.value)}
                  onKeyDown={(e) => handlePinKeyDown(index, e)}
                  style={{
                    width: '44px',
                    height: '52px',
                    fontSize: '22px',
                    fontWeight: 700,
                    textAlign: 'center',
                    backgroundColor: '#FFFFFF',
                    border: '1px solid var(--border)',
                    borderRadius: 'var(--radius-sm)',
                    outline: 'none',
                    color: 'var(--primary)',
                  }}
                  autoFocus={index === 0}
                />
              ))}
              <button
                type="button"
                tabIndex={-1}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => setShowPin((prev) => !prev)}
                aria-label={showPin ? 'Hide security PIN' : 'Show security PIN'}
                aria-pressed={showPin}
                style={{
                  width: '36px',
                  height: '36px',
                  borderRadius: 'var(--radius-sm)',
                  border: '1px solid var(--border)',
                  backgroundColor: '#FFFFFF',
                  cursor: 'pointer',
                  color: 'var(--text-secondary)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0,
                }}
              >
                {showPin ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>

            <button
              type="submit"
              className="btn btn-primary btn-lg"
              disabled={loading || pin.join('').length !== 6}
              style={{ width: '100%' }}
            >
              <span>{loading ? 'Verifying...' : 'Verify & Launch Dashboard'}</span>
              <ShieldCheck size={16} />
            </button>

            <div style={{ textAlign: 'center' }}>
              <button
                type="button"
                className="btn-ghost"
                onClick={() => { setStep('credentials'); setPin(['', '', '', '', '', '']); setError(null); }}
                style={{ fontSize: '12px', color: 'var(--text-secondary)' }}
              >
                ← Back to credentials
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};

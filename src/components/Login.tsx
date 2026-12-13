"use client";

import { useState, type FormEvent } from "react";
import {
  ArrowRight,
  CircleAlert,
  Eye,
  EyeOff,
  FileText,
  KeyRound,
  LoaderCircle,
  LockKeyhole,
  Mail,
} from "lucide-react";
import Wordmark from "./brand/InfocusWordmarkAnimation";
import "./login.css";

// Decorative chart pairs, independent of workspace data.
const illustratedBars = [
  [37, 26], [53, 34], [47, 28], [67, 40], [59, 35], [80, 48], [94, 58],
];

export default function Login() {
  const [visible, setVisible] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    setError("");
    const form = new FormData(event.currentTarget);
    try {
      const response = await fetch("/api/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username: form.get("username"),
          password: form.get("password"),
        }),
      });
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body.error || "Sign-in failed. Please try again.");
      }
      window.location.replace("/");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to sign in.");
      setPending(false);
    }
  }

  return (
    <main className="login-screen">
      <section className="login-panel" aria-labelledby="login-heading">
        <div className="login-content">
          <div className="login-brand">
            <Wordmark mode="idle" loop={false} />
            <span>PO TRACKER</span>
          </div>
          <form className="login-form" onSubmit={signIn} aria-busy={pending}>
            <h1 id="login-heading">Sign in</h1>
            <p>Use your admin account to open the workspace.</p>
            <label htmlFor="username">Email or username</label>
            <div className="credential">
              <Mail size={18} aria-hidden="true" />
              <input
                id="username"
                name="username"
                placeholder="you@company.com"
                type="text"
                inputMode="email"
                required
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
              />
            </div>
            <label htmlFor="password">Password</label>
            <div className="credential">
              <LockKeyhole size={18} aria-hidden="true" />
              <input
                id="password"
                name="password"
                placeholder="Enter your password"
                type={visible ? "text" : "password"}
                required
                autoComplete="current-password"
              />
              <button
                type="button"
                aria-label={visible ? "Hide password" : "Show password"}
                onClick={() => setVisible((wasVisible) => !wasVisible)}
              >
                {visible ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </div>
            {error && (
              <div role="alert" className="login-error">
                <CircleAlert size={16} aria-hidden="true" />
                {error}
              </div>
            )}
            <button className="login-submit" type="submit" disabled={pending}>
              {pending ? "Signing in…" : "Sign in to workspace"}
              {pending ? (
                <LoaderCircle className="login-spinner" size={18} aria-hidden="true" />
              ) : (
                <ArrowRight size={18} aria-hidden="true" />
              )}
            </button>
          </form>
          <div className="login-support">
            <KeyRound size={17} aria-hidden="true" />
            <p>For access or a password reset, contact a workspace admin.</p>
          </div>
        </div>
      </section>
      <section className="login-story" aria-labelledby="login-story-heading">
        <div className="login-story-content">
          <h2 id="login-story-heading">
            Purchase orders<br />
            <span>&amp; profitability.</span>
          </h2>
          <p>Follow each order from client billing to resource costs and partner shares.</p>
          <div className="login-ledger" aria-hidden="true">
            <div className="login-ledger-sheet">
              <div className="login-ledger-head">
                <FileText size={17} />
                Purchase order
              </div>
              <div className="login-ledger-lines"><i /><i /><i /></div>
            </div>
            <div className="login-chart">
              <div className="login-chart-legend">
                <span>Revenue</span>
                <span>Cost</span>
              </div>
              <div className="login-chart-plot">
                {illustratedBars.map(([revenue, cost], index) => (
                  <div className="login-chart-pair" key={index}>
                    <i style={{ height: revenue + "%" }} />
                    <i style={{ height: cost + "%" }} />
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </section>
    </main>
  );
}

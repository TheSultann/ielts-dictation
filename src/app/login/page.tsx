"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertCircle } from "lucide-react";
import { AppShell } from "@/components/navigation/AppShell";
import { GoogleAuthButton } from "@/components/navigation/GoogleAuthButton";
import { useStorage } from "@/components/storage/StorageProvider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

/**
 * Sign-in page backed by AWS Amplify Gen 3 (Better Auth).
 * Guest progress in localStorage / IndexedDB is preserved and merged
 * into the account via StorageManager.onUserSignedIn on first login.
 */
export default function LoginPage() {
  const router = useRouter();
  const { signInWithEmail, signInWithGoogle } = useStorage();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);

  const handleGoogleSignIn = async () => {
    setError(null);
    setGoogleLoading(true);
    try {
      const result = await signInWithGoogle();
      if (result.error) {
        setError(result.error);
      }
    } finally {
      setGoogleLoading(false);
    }
  };

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const result = await signInWithEmail(email, password);
      if (result.error) {
        setError(result.error);
        return;
      }
      router.push("/");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AppShell>
      <div className="mx-auto flex w-full max-w-[400px] flex-col gap-6 pt-6 sm:pt-12">
        <div className="flex flex-col gap-1.5 text-center">
          <h1 className="font-heading text-2xl font-bold tracking-tight text-foreground">
            Log in
          </h1>
          <p className="text-sm text-muted-foreground">
            Sign in to sync your practice progress across devices.
          </p>
        </div>

        <div className="flex flex-col gap-4 rounded-xl border border-border bg-card p-5 sm:p-6">
          <GoogleAuthButton
            loading={googleLoading}
            disabled={submitting}
            onClick={() => void handleGoogleSignIn()}
          />

          <div className="flex items-center gap-3 text-[13px] text-muted-foreground">
            <span className="h-px flex-1 bg-border" />
            <span>or</span>
            <span className="h-px flex-1 bg-border" />
          </div>

          <form
            onSubmit={(e) => void handleSubmit(e)}
            className="flex flex-col gap-4"
          >
            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="login-email"
                className="text-sm font-medium text-foreground"
              >
                Email
              </label>
              <Input
                id="login-email"
                type="email"
                autoComplete="email"
                placeholder="you@example.com"
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value);
                  if (error) setError(null);
                }}
                required
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="login-password"
                className="text-sm font-medium text-foreground"
              >
                Password
              </label>
              <Input
                id="login-password"
                type="password"
                autoComplete="current-password"
                placeholder="Enter your password"
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  if (error) setError(null);
                }}
                required
              />
            </div>

            {error ? (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-lg border border-error/30 bg-error-bg/50 px-3 py-2 text-[13px] text-error"
              >
                <AlertCircle className="mt-0.5 size-4 shrink-0" />
                <span>{error}</span>
              </div>
            ) : null}

            <Button
              type="submit"
              disabled={submitting || googleLoading}
              className="w-full"
            >
              {submitting ? "Logging in..." : "Log in"}
            </Button>
          </form>

          <p className="text-center text-sm text-muted-foreground">
            Don&apos;t have an account?{" "}
            <Link
              href="/register"
              className="font-medium text-primary hover:underline"
            >
              Register
            </Link>
          </p>
        </div>
      </div>
    </AppShell>
  );
}

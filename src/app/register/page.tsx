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
 * Registration page backed by AWS Amplify Gen 3 (Better Auth).
 * Guest progress in localStorage / IndexedDB is preserved and merged
 * into the account via StorageManager.onUserSignedIn on first sign-up.
 */
export default function RegisterPage() {
  const router = useRouter();
  const { signUpWithEmail, signInWithGoogle } = useStorage();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);

  const handleGoogleSignIn = async () => {
    setError(null);
    setNotice(null);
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
    setNotice(null);
    setSubmitting(true);
    try {
      const result = await signUpWithEmail(email, password);
      if (result.error) {
        setError(result.error);
        return;
      }
      setNotice("Account created. Check your email if confirmation is required.");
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
            Register
          </h1>
          <p className="text-sm text-muted-foreground">
            Create an account to save and sync your IELTS dictation progress.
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
                htmlFor="register-email"
                className="text-sm font-medium text-foreground"
              >
                Email
              </label>
              <Input
                id="register-email"
                type="email"
                autoComplete="email"
                placeholder="you@example.com"
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value);
                  if (error) setError(null);
                  if (notice) setNotice(null);
                }}
                required
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="register-password"
                className="text-sm font-medium text-foreground"
              >
                Password
              </label>
              <Input
                id="register-password"
                type="password"
                autoComplete="new-password"
                placeholder="Create a password"
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  if (error) setError(null);
                  if (notice) setNotice(null);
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

            {notice ? (
              <p
                role="status"
                className="rounded-lg border border-border bg-secondary/60 px-3 py-2 text-[13px] text-muted-foreground"
              >
                {notice}
              </p>
            ) : null}

            <Button
              type="submit"
              disabled={submitting || googleLoading}
              className="w-full"
            >
              {submitting ? "Creating account..." : "Register"}
            </Button>
          </form>

          <p className="text-center text-sm text-muted-foreground">
            Already have an account?{" "}
            <Link
              href="/login"
              className="font-medium text-primary hover:underline"
            >
              Log in
            </Link>
          </p>
        </div>
      </div>
    </AppShell>
  );
}

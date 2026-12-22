"use client";

import { useReducer } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@repo/ui/components/button";
import { Field, FieldContent, FieldError, FieldGroup, FieldLabel } from "@repo/ui/components/field";
import { Input } from "@repo/ui/components/input";
import { OTPInput } from "@repo/ui/components/otp-input";
import { toast } from "@repo/ui/components/sonner";
import { cn } from "cn";
import { useForm } from "@tanstack/react-form";
import { useMutation } from "@tanstack/react-query";
import { z } from "zod";

import { authClient } from "#/lib/auth-client.ts";
import { authFailureOf } from "#/lib/auth-failure.ts";
import { authFlowReducer, initialAuthFlow } from "./auth-flow.ts";

const CODE_LENGTH = 6;

const emailSchema = z.email("Invalid email address");

const CODE_ERRORS = new Map([
  ["INVALID_OTP", "That code isn't right. Check it and try again."],
  ["OTP_EXPIRED", "That code has expired. Send a new one."],
  ["TOO_MANY_ATTEMPTS", "Too many tries. Send a new code."],
]);

const toastFailure = (thrown: Error) => {
  const failure = authFailureOf(thrown);

  toast.error(CODE_ERRORS.get(failure.code ?? "") ?? failure.message);
};

const sendCode = async (email: string) => {
  try {
    await authClient.emailOtp.sendVerificationOtp({ email, type: "sign-in" });

    return true;
  } catch (error) {
    toastFailure(error instanceof Error ? error : new Error("Sign-in failed."));

    return false;
  }
};

const EmailStep = ({ onSent }: { onSent: (email: string) => void }) => {
  const form = useForm({
    defaultValues: {
      email: "",
    },
    onSubmit: async ({ value }) => {
      if (await sendCode(value.email)) {
        onSent(value.email);
      }
    },
    validators: {
      onSubmit: z.object({ email: emailSchema }),
    },
  });

  return (
    <form
      className="grid gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        void form.handleSubmit();
      }}
    >
      <FieldGroup className="gap-2">
        <form.Field name="email" validators={{ onBlur: emailSchema }}>
          {(field) => {
            const isInvalid = field.state.meta.isTouched && !field.state.meta.isValid;

            return (
              <Field data-invalid={isInvalid} className="gap-1">
                <FieldLabel className="sr-only" htmlFor="email">
                  Email
                </FieldLabel>
                <FieldContent>
                  <Input
                    id="email"
                    data-test="email-input"
                    name={field.name}
                    value={field.state.value}
                    onBlur={field.handleBlur}
                    onChange={(event) => {
                      field.handleChange(event.target.value);
                    }}
                    aria-invalid={isInvalid}
                    required
                    type="email"
                    placeholder="name@example.com"
                    autoCapitalize="none"
                    autoComplete="email"
                    autoCorrect="off"
                  />
                </FieldContent>
                {isInvalid && <FieldError errors={field.state.meta.errors} />}
              </Field>
            );
          }}
        </form.Field>
      </FieldGroup>
      <form.Subscribe selector={(state) => state.isSubmitting}>
        {(isSubmitting) => (
          <Button type="submit" loading={isSubmitting}>
            Continue with email
          </Button>
        )}
      </form.Subscribe>
    </form>
  );
};

const CodeStep = ({
  email,
  nextPath,
  resending,
  onBack,
  onResend,
}: {
  email: string;
  nextPath: string;
  resending: boolean;
  onBack: () => void;
  onResend: () => void;
}) => {
  const router = useRouter();

  return (
    <div className="grid gap-4">
      <p className="text-muted-foreground text-center text-sm">
        We sent a {CODE_LENGTH}-digit code to <span className="text-foreground">{email}</span>.
      </p>
      <Field className="items-center">
        <FieldLabel className="sr-only" htmlFor="code">
          Sign-in code
        </FieldLabel>
        <OTPInput
          id="code"
          data-test="code-input"
          length={CODE_LENGTH}
          group
          autoFocus
          verify={async (otp) => {
            const [emailPrefix] = email.split("@");

            try {
              await authClient.signIn.emailOtp({ email, name: emailPrefix ?? "User", otp });

              return true;
            } catch (error) {
              toastFailure(error instanceof Error ? error : new Error("Sign-in failed."));

              return false;
            }
          }}
          onSuccess={() => {
            router.replace(nextPath);
          }}
        />
      </Field>
      <div className="flex justify-between">
        <Button variant="link" size="sm" type="button" onClick={onBack}>
          Use a different email
        </Button>
        <Button variant="link" size="sm" type="button" loading={resending} onClick={onResend}>
          Resend code
        </Button>
      </div>
    </div>
  );
};

type AuthFormProps = {
  /**
   * Resolved server-side (see next-path.ts) and passed in, so the form has no
   * `useSearchParams` hook and renders in a single pass — no client-side
   * Suspense boundary, and therefore no hydration gap where the Github button is
   * missing from the server-rendered DOM. (The page's own Suspense around the
   * searchParams read is filled in the same server response.)
   */
  nextPath: string;
} & React.HTMLAttributes<HTMLDivElement>;

export const AuthForm = ({ className, nextPath, ...props }: AuthFormProps) => {
  const [flow, dispatch] = useReducer(authFlowReducer, initialAuthFlow);

  const github = useMutation({
    mutationFn: async () =>
      await authClient.signIn.social({ callbackURL: nextPath, provider: "github" }),
    networkMode: "always",
    onError: toastFailure,
    onMutate: () => {
      dispatch({ type: "github-started" });
    },
    onSettled: () => {
      dispatch({ type: "github-settled" });
    },
  });

  const handleResend = async (email: string) => {
    dispatch({ type: "resend-started" });

    if (await sendCode(email)) {
      toast.success(`Sent a new code to ${email}`);
    }

    dispatch({ type: "resend-settled" });
  };

  if (flow.step === "code") {
    const { email } = flow;

    return (
      <div className={cn("grid gap-6", className)} {...props}>
        <CodeStep
          email={email}
          nextPath={nextPath}
          resending={flow.resend === "sending"}
          onBack={() => {
            dispatch({ type: "back" });
          }}
          onResend={() => {
            void handleResend(email);
          }}
        />
      </div>
    );
  }

  return (
    <div className={cn("grid gap-6", className)} {...props}>
      <Button
        variant="outline"
        type="button"
        loading={flow.github === "redirecting"}
        onClick={() => {
          github.mutate();
        }}
      >
        Continue with Github
      </Button>
      <div className="relative">
        <div className="absolute inset-0 flex items-center">
          <span className="w-full border-t" />
        </div>
        <div className="relative flex justify-center text-xs uppercase">
          <span className="bg-background text-muted-foreground px-2">Or</span>
        </div>
      </div>
      <EmailStep
        onSent={(email) => {
          dispatch({ email, type: "code-sent" });
        }}
      />
    </div>
  );
};

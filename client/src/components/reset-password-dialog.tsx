import { useForm } from "@tanstack/react-form";
import { useMutation } from "@tanstack/react-query";
import type * as z from "zod";

import { FormField } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { resetPasswordSchema } from "@/lib/validation";
import { auth } from "@/service/api";
import { handleUnauthorized } from "@/service/http";
import useAuthStore from "@/store/auth";
import { showToast } from "@/utils/toast";

interface ResetPasswordDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function ResetPasswordDialog({ open, onOpenChange }: ResetPasswordDialogProps) {
  const reset = useMutation({
    mutationFn: (values: z.infer<typeof resetPasswordSchema>) =>
      auth.updatePassword({
        current_password: values.currentPassword,
        password: values.password,
      }),
    onSuccess: () => {
      showToast("Password updated, please sign in", "success");
      onOpenChange(false);
      handleUnauthorized(useAuthStore.getState().token);
    },
  });

  const form = useForm({
    defaultValues: { currentPassword: "", password: "", confirmPassword: "" },
    validators: { onSubmit: resetPasswordSchema },
    onSubmit: ({ value }) => {
      reset.mutate(value);
    },
  });

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) form.reset();
        onOpenChange(next);
      }}
    >
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Change Password</DialogTitle>
        </DialogHeader>
        <form
          className="flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            void form.handleSubmit();
          }}
        >
          <form.Field name="currentPassword">
            {(field) => (
              <FormField
                label="Current password"
                htmlFor="current-password"
                errors={field.state.meta.errors}
              >
                <Input
                  id="current-password"
                  type="password"
                  autoComplete="current-password"
                  placeholder="Enter your current password"
                  value={field.state.value}
                  onBlur={field.handleBlur}
                  onChange={(event) => field.handleChange(event.target.value)}
                />
              </FormField>
            )}
          </form.Field>

          <form.Field name="password">
            {(field) => (
              <FormField
                label="New Password"
                htmlFor="reset-password"
                errors={field.state.meta.errors}
              >
                <Input
                  id="reset-password"
                  type="password"
                  autoComplete="new-password"
                  placeholder="At least 6 characters"
                  value={field.state.value}
                  onBlur={field.handleBlur}
                  onChange={(event) => field.handleChange(event.target.value)}
                />
              </FormField>
            )}
          </form.Field>

          <form.Field name="confirmPassword">
            {(field) => (
              <FormField
                label="Confirm Password"
                htmlFor="reset-confirm"
                errors={field.state.meta.errors}
              >
                <Input
                  id="reset-confirm"
                  type="password"
                  autoComplete="new-password"
                  placeholder="Repeat the new password"
                  value={field.state.value}
                  onBlur={field.handleBlur}
                  onChange={(event) => field.handleChange(event.target.value)}
                />
              </FormField>
            )}
          </form.Field>

          <DialogFooter>
            <Button type="submit" size="sm" disabled={reset.isPending}>
              {reset.isPending ? "Saving…" : "Save"}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => {
                form.reset();
                onOpenChange(false);
              }}
            >
              Cancel
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

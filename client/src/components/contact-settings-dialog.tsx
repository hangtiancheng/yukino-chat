import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { contact } from "@/service/api";
import { keys, tagsQuery } from "@/service/queries";
import { isGroupId } from "@/service/schemas";
import useAuthStore from "@/store/auth";
import { showToast } from "@/utils/toast";

interface ContactSettingsDialogProps {
  contactId: string;
  name: string;
  remark: string;
  initialTag?: string;
  onOpenChange: (open: boolean) => void;
}

export function ContactSettingsDialog({
  contactId,
  name,
  remark,
  initialTag,
  onOpenChange,
}: ContactSettingsDialogProps) {
  const queryClient = useQueryClient();
  const userId = useAuthStore((state) => state.userInfo.uuid);

  const [noteName, setNoteName] = useState(remark);
  const [tagId, setTagId] = useState(initialTag ?? "");
  const [newTag, setNewTag] = useState("");

  const group = isGroupId(contactId);
  const tags = useQuery({ ...tagsQuery(userId), enabled: !group });

  const refreshContacts = () => queryClient.invalidateQueries({ queryKey: keys.contacts.all });

  const createTag = useMutation({
    mutationFn: (name: string) => contact.addTag(userId, name),
    onSuccess: (tag) => {
      setTagId(tag.tag_id);
      setNewTag("");
      void refreshContacts();
    },
  });

  const save = useMutation({
    mutationFn: () =>
      contact.update({
        user_id: userId,
        contact_id: contactId,
        note_name: noteName.trim(),
        tag_id: group ? undefined : tagId,
      }),
    onSuccess: () => {
      if (group) void queryClient.invalidateQueries({ queryKey: keys.groups.all });
      showToast("Contact updated", "success");
      void refreshContacts();
      onOpenChange(false);
    },
  });

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{group ? "Edit remark" : "Edit contact"}</DialogTitle>
        </DialogHeader>

        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="contact-note">Remark</Label>
            <Input
              id="contact-note"
              placeholder={name}
              maxLength={128}
              value={noteName}
              onChange={(event) => setNoteName(event.target.value)}
            />
          </div>

          <p className="text-xs text-muted-foreground">Only you can see this remark.</p>
          {!group && (
            <>
              <div className="flex flex-col gap-1.5">
                <Label>Tag</Label>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => setTagId("")}
                    className={cn(
                      "cursor-pointer rounded-full border border-border px-2.5 py-1 text-xs transition-colors",
                      tagId === "" ? "bg-primary text-primary-foreground" : "hover:bg-accent",
                    )}
                  >
                    None
                  </button>
                  {(tags.data ?? []).map((tag) => (
                    <button
                      key={tag.tag_id}
                      type="button"
                      onClick={() => setTagId(tag.tag_id)}
                      className={cn(
                        "cursor-pointer rounded-full border border-border px-2.5 py-1 text-xs transition-colors",
                        tagId === tag.tag_id
                          ? "bg-primary text-primary-foreground"
                          : "hover:bg-accent",
                      )}
                    >
                      {tag.name}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-end gap-2">
                <div className="flex flex-1 flex-col gap-1.5">
                  <Label htmlFor="contact-new-tag">New tag</Label>
                  <Input
                    id="contact-new-tag"
                    placeholder="e.g. Work"
                    value={newTag}
                    onChange={(event) => setNewTag(event.target.value)}
                  />
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!newTag.trim() || createTag.isPending}
                  onClick={() => createTag.mutate(newTag.trim())}
                >
                  Add
                </Button>
              </div>
            </>
          )}
        </div>

        <DialogFooter>
          <Button
            size="sm"
            disabled={save.isPending || createTag.isPending}
            onClick={() => save.mutate()}
          >
            {save.isPending ? "Saving…" : "Save"}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

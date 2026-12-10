"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { PageTitle } from "@/components/admin/event-header";
import { Button } from "@/components/admin/ui/button";
import { Avatar, Badge } from "@/components/admin/ui/misc";
import { Icon } from "@/components/admin/ui/icon";
import { useToast } from "@/components/admin/ui/toast";
import { adminAPI } from "@/lib/admin/admin-api";
import { keys, useAdmin } from "@/lib/admin/hooks";
import type { Admin } from "@/lib/admin/types";
import { cn } from "@/lib/utils";

export default function AccountPage() {
  const admin = useAdmin();
  const client = useQueryClient();
  const router = useRouter();
  const toast = useToast();
  const photo = useRef<HTMLInputElement>(null);
  const [details, setDetails] = useState({ name: admin.name, username: admin.username, email: admin.email, phone: admin.phone ?? "" });
  const [pw, setPw] = useState({ current: "", next: "", confirm: "" });
  const [uploading, setUploading] = useState(false);
  const onSaved = (a: Admin) => client.setQueryData(keys.me, a);
  const fail = (e: unknown) => toast((e as Error).message, "error");

  const saveDetails = useMutation({ mutationFn: () => adminAPI.updateAccount({ name: details.name.trim(), username: details.username.trim(), email: details.email.trim(), phone: details.phone.trim() || null }), onSuccess: (a) => { onSaved(a); toast("Details saved."); }, onError: fail });
  const setAvatar = useMutation({ mutationFn: (url: string | null) => adminAPI.updateAccount({ avatar_url: url }), onSuccess: (a) => { onSaved(a); toast(a.avatar_url ? "Profile photo updated." : "Profile photo removed."); }, onError: fail });
  const changePassword = useMutation({ mutationFn: () => adminAPI.changePassword(pw.current, pw.next), onSuccess: () => { setPw({ current: "", next: "", confirm: "" }); toast("Password updated."); }, onError: fail });

  const strong = pw.next.length >= 12 && /[A-Za-z]/.test(pw.next) && /\d/.test(pw.next) && /[^A-Za-z0-9]/.test(pw.next);
  const matches = pw.next === pw.confirm;
  const emailOk = /^\S+@\S+\.\S+$/.test(details.email.trim());

  async function upload(file?: File) {
    if (!file) return;
    if (!/^image\/(png|jpe?g)$/.test(file.type) || file.size > 2 * 1024 * 1024) { toast("Use a JPG or PNG up to 2 MB.", "error"); return; }
    setUploading(true);
    try { setAvatar.mutate((await adminAPI.upload(file)).url); } catch (e) { fail(e); } finally { setUploading(false); if (photo.current) photo.current.value = ""; }
  }
  async function logout() { try { await adminAPI.logout(); } finally { client.clear(); router.replace("/admin/login"); } }

  return (
    <div className="flex max-w-[960px] flex-col gap-5">
      <PageTitle actions={<Button variant="danger" icon="logout" onClick={logout}>Log out</Button>}>Account Settings</PageTitle>
      <p className="-mt-3 text-body-sm text-muted-text">Update your profile photo, personal details, and password.</p>

      <section className="card flex flex-wrap items-center justify-between gap-5 p-6">
        <div className="flex items-center gap-4">
          <Avatar src={admin.avatar_url} name={admin.name} className="h-16 w-16 bg-primary text-headline-md text-on-primary" />
          <div className="flex flex-col gap-1">
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 className="text-headline-sm text-primary">{admin.name}</h2>
              {admin.role === "super_admin" ? <Badge tone="warning"><Icon name="shield_person" className="text-label-sm" />Super Admin</Badge> : <Badge>Admin</Badge>}
            </div>
            <p className="text-body-sm text-muted-text">JPG or PNG up to 2 MB. Shown in the top bar and audit history.</p>
          </div>
        </div>
        <div className="flex items-center gap-2.5">
          <Button variant="outline" icon="photo_camera" busy={uploading || setAvatar.isPending} onClick={() => photo.current?.click()}>Change photo</Button>
          <input ref={photo} type="file" accept="image/png,image/jpeg" className="hidden" onChange={(e) => void upload(e.target.files?.[0])} />
          {admin.avatar_url && <Button variant="secondary" onClick={() => setAvatar.mutate(null)}>Remove</Button>}
        </div>
      </section>

      <section className="card flex flex-col gap-5 p-6">
        <div><h2 className="text-headline-sm text-primary">Personal Details</h2><p className="text-body-sm text-muted-text">Manage your display name, username, and contact email.</p></div>
        <form className="grid grid-cols-1 gap-4 md:grid-cols-2" onSubmit={(e) => { e.preventDefault(); saveDetails.mutate(); }}>
          <label className="flex flex-col gap-1.5"><span className="label">Full Name</span><input className="field" required value={details.name} onChange={(e) => setDetails({ ...details, name: e.target.value })} autoComplete="name" /></label>
          <label className="flex flex-col gap-1.5"><span className="label">Username</span><input className="field" required value={details.username} onChange={(e) => setDetails({ ...details, username: e.target.value.replace(/\s/g, "") })} autoComplete="username" /></label>
          <label className="flex flex-col gap-1.5"><span className="label">Email Address</span><input className={cn("field", !emailOk && "border-danger-solid")} type="email" required value={details.email} onChange={(e) => setDetails({ ...details, email: e.target.value })} autoComplete="email" /></label>
          <label className="flex flex-col gap-1.5"><span className="label">Phone Number</span><input className="field" type="tel" value={details.phone} placeholder="+256 …" onChange={(e) => setDetails({ ...details, phone: e.target.value })} autoComplete="tel" /></label>
          <div className="flex justify-end border-t border-outline pt-4 md:col-span-2"><Button type="submit" busy={saveDetails.isPending} disabled={!details.name.trim() || !details.username.trim() || !emailOk}>Save Details</Button></div>
        </form>
      </section>

      <section className="card flex flex-col gap-5 p-6">
        <div><h2 className="text-headline-sm text-primary">Change Password</h2><p className="text-body-sm text-muted-text">Use at least 12 characters with a mix of letters, numbers, and symbols.</p></div>
        <form className="grid grid-cols-1 gap-4 md:grid-cols-3" onSubmit={(e) => { e.preventDefault(); if (strong && matches && pw.current) changePassword.mutate(); }}>
          <label className="flex flex-col gap-1.5"><span className="label">Current Password</span><input className="field" type="password" autoComplete="current-password" value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} /></label>
          <label className="flex flex-col gap-1.5"><span className="label">New Password</span><input className="field" type="password" autoComplete="new-password" placeholder="Minimum 12 characters" value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} />
            {pw.next && !strong && <span className="text-body-sm text-on-danger-bg">Needs 12+ characters with a letter, a number and a symbol.</span>}</label>
          <label className="flex flex-col gap-1.5"><span className="label">Confirm Password</span><input className="field" type="password" autoComplete="new-password" placeholder="Re-enter new password" value={pw.confirm} onChange={(e) => setPw({ ...pw, confirm: e.target.value })} />
            {pw.confirm && !matches && <span className="text-body-sm text-on-danger-bg">The passwords do not match.</span>}</label>
          <div className="flex justify-end border-t border-outline pt-4 md:col-span-3"><Button type="submit" busy={changePassword.isPending} disabled={!pw.current || !strong || !matches}>Update Password</Button></div>
        </form>
      </section>
    </div>
  );
}

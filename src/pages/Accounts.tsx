import { FormEvent, useEffect, useState } from "react";
import { Card, CardTitle, ReloadButton, Skeleton, ButtonSpinner, confirmDialog } from "../components/ui";
import { Account, accountRequest } from "../lib/accounts";
import { useAuth } from "../lib/auth";

const pageSize = 25;
const field = "block w-full rounded-lg border border-line px-3 py-2";
const button = "rounded-lg border border-line px-3 py-2 text-sm font-semibold disabled:opacity-50";

export default function Accounts() {
  const { user } = useAuth();
  const [rows, setRows] = useState<Account[]>([]);
  const [page, setPage] = useState(0);
  const [revision, setRevision] = useState(0);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [adding, setAdding] = useState(false);
  const [inactive, setInactive] = useState<string[] | null>(null);
  const [statusMessage, setStatusMessage] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    accountRequest<string[]>("/users/inactive", { signal: controller.signal })
      .then(ids => { if (!controller.signal.aborted) setInactive(ids); })
      .catch(() => { if (!controller.signal.aborted) { setInactive(null); setStatusMessage("Status akun belum tersedia. Pastikan migrasi 021 sudah dijalankan."); } });
    return () => controller.abort();
  }, [revision, user?.id]);

  async function setActive(id: string, name: string, active: boolean) {
    if (!await confirmDialog(active ? `Aktifkan lagi akun ${name}?` : `Nonaktifkan akun ${name}? Dia tidak bisa masuk sampai diaktifkan lagi.`)) return;
    setSaving(true);
    setStatusMessage("");
    try {
      await accountRequest("/users/" + id + "/status", { method: "POST", body: JSON.stringify({ active }) });
      setStatusMessage(active ? `Akun ${name} sudah aktif lagi.` : `Akun ${name} sudah dinonaktifkan.`);
      setRevision(n => n + 1);
    } catch (e) { setStatusMessage(e instanceof Error ? e.message : "Status akun gagal diubah."); }
    finally { setSaving(false); }
  }
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError("");
    accountRequest<Account[]>("/users?offset=" + page * pageSize + "&limit=" + (pageSize + 1), { signal: controller.signal })
      .then(data => { if (!controller.signal.aborted) setRows(data); })
      .catch(e => { if (!controller.signal.aborted) setError(e instanceof Error ? e.message : "Daftar akun gagal dimuat."); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [page, revision, user?.id]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const form = event.currentTarget;
    setSaving(true);
    setMessage("");
    try {
      const outcome = await accountRequest<{ audit: "pending" | "recorded"; message?: string }>("/users", { method: "POST", body: JSON.stringify(Object.fromEntries(new FormData(form).entries())) });
      form.reset();
      setAdding(false);
      setMessage(outcome.audit === "recorded" ? "Akun staf dibuat dan tercatat di Audit Log." : outcome.message || "Akun dibuat. Audit belum terkonfirmasi.");
      setPage(0);
      setRevision(n => n + 1);
    } catch (e) { setMessage(e instanceof Error ? e.message : "Pembuatan akun gagal."); }
    finally { setSaving(false); }
  }
  async function reconcile(id: string) {
    setSaving(true);
    setMessage("");
    try {
      await accountRequest("/users/" + id + "/reconcile-audit", { method: "POST" });
      setMessage("Pembuatan akun ini sudah tercatat di Audit Log.");
    } catch (e) { setMessage(e instanceof Error ? e.message : "Gagal memeriksa audit."); }
    finally { setSaving(false); }
  }
  return <div className="space-y-5">
    <h1 className="text-2xl font-extrabold sm:text-3xl">Daftar akun</h1>
    {user?.role === "Admin" && <Card>
      <CardTitle title="Buat akun staf" />
      <form onSubmit={submit} className="grid gap-3">
        <label>Nama lengkap<input name="full_name" required maxLength={120} className={field} /></label>
        <label>Email<input type="email" name="email" required className={field} /></label>
        <label>Password awal (minimal 12 karakter)<input type="password" name="password" autoComplete="new-password" required minLength={12} maxLength={72} className={field} /></label>
        <button disabled={saving} className={button + " bg-teal text-white"}>{saving ? <ButtonSpinner /> : "Buat akun staf"}</button>
      </form>
      {message && <p role="status" className="mt-2">{message}</p>}
    </Card>}
    <Card>
      <CardTitle title="Pengguna toko" right={<ReloadButton onClick={() => setRevision(n => n + 1)} />} />
      {statusMessage && <p role="status" className="mb-2 text-sm">{statusMessage}</p>}
      {loading ? <Skeleton variant="table" /> : error ? <p role="alert">{error}</p> : <>
        <table className="stack w-full text-left text-sm"><thead><tr><th>Nama</th><th>Peran</th><th>Terdaftar</th><th>Status</th>{user?.role === "Admin" && <><th>Akses</th><th>Audit</th></>}</tr></thead>
          <tbody>{rows.slice(0, pageSize).map(row => <tr key={row.id} className="border-t border-line">
            <td data-label="Nama" className="py-2">{row.full_name || "Tanpa nama"}</td><td data-label="Peran" className="capitalize">{row.role}</td>
            <td data-label="Terdaftar">{new Date(row.created_at).toLocaleDateString("id-ID")}</td>
            <td data-label="Status">{inactive === null ? "—" : inactive.includes(row.id) ? <span className="font-semibold text-alert">Nonaktif</span> : "Aktif"}</td>
            {user?.role === "Admin" && <td data-label="Akses">{row.role === "staff" && inactive !== null && <button className={button} disabled={saving}
              onClick={() => void setActive(row.id, row.full_name || "tanpa nama", inactive.includes(row.id))}>{inactive.includes(row.id) ? "Aktifkan" : "Nonaktifkan"}</button>}</td>}
            {user?.role === "Admin" && <td data-label="Audit">{row.role === "staff" && <button className={button} disabled={saving}
              onClick={() => reconcile(row.id)}>Periksa audit</button>}</td>}
          </tr>)}</tbody></table>
        {!rows.length && <p>Halaman ini kosong.</p>}
      </>}
      <div className="mt-4 flex gap-2">
        <button className={button} disabled={loading || page === 0} onClick={() => setPage(n => n - 1)}>Sebelumnya</button>
        <button className={button} disabled={loading || Boolean(error) || rows.length <= pageSize} onClick={() => setPage(n => n + 1)}>Berikutnya</button>
      </div>
    </Card>
  </div>;
}
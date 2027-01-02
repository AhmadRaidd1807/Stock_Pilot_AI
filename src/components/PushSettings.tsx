import { useEffect, useState } from 'react';
import { accountRequest } from '../lib/accounts';
import { useAuth } from '../lib/auth';
import { cleanupPush, enablePush, binding, pushPermission, reconcilePush, supportedPush, PushConfig, PushDevice, PushPreferences, PushRegistrationError, getPushDiagnostics, setPushDiagnosticMode, inspectPush, PushInspection } from '../lib/webPush';
import { Card, CardTitle, Modal } from './ui';
const labels: Record<keyof PushPreferences,string> = {
  push_enabled:'Kirim notifikasi ke perangkat', stock_alerts:'Peringatan stok', expiry_alerts:'Kedaluwarsa',
  anomaly_alerts:'Anomali inventaris', purchase_order_alerts:'Purchase order',
  report_alerts:'Briefing dan laporan', failure_alerts:'Kegagalan proses'
};
const button = 'rounded-xl bg-teal px-4 py-2 text-sm font-semibold text-white disabled:opacity-50';

export function PushOnboarding() {
  const { user } = useAuth();
  const [open, setOpen] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState('');
  useEffect(() => {
    setOpen(false);
    if (!user || !supportedPush()) return;
    let active = true;
    void reconcilePush(user.id).catch(() => {});
    let dismissed = true;
    try { dismissed = !!localStorage.getItem('stockpilot-push-onboarding-'+user.id); } catch { /* no repeated prompt */ }
    if (dismissed || pushPermission() === 'denied' || binding()?.user === user.id) return;
    void accountRequest<PushConfig>('/push/config').then(config => { if (active && config.enabled) setOpen(true); }).catch(() => {});
    return () => { active = false; };
  }, [user?.id]);
  function dismiss() {
    if (user) try { localStorage.setItem('stockpilot-push-onboarding-'+user.id,'done'); } catch { /* private mode */ }
    setOpen(false);
  }
  if (!open || !user) return null;
  return <Modal narrow title="Aktifkan Notifikasi" onClose={() => { if (!busy) dismiss(); }}>
    <p className="text-sm text-ink/70">Dapatkan peringatan stok, kedaluwarsa, purchase order, dan aktivitas penting langsung pada perangkat Anda.</p>
    <p className="mt-2 text-xs text-ink/60">Isi pada layar kunci dibuat ringkas. Detail tersedia setelah masuk ke StockPilot AI.</p>
    {error && <p role="alert" className="mt-3 text-sm text-alert">{error}</p>}
    <div className="mt-5 flex flex-wrap gap-3">
      <button className={button} disabled={busy} onClick={() => {
        setBusy(true); setError('');
        void enablePush(user.id).then(dismiss).catch(e => { setError(e.message); try { localStorage.setItem('stockpilot-push-onboarding-'+user.id,'done'); } catch { /* storage unavailable */ } }).finally(() => setBusy(false));
      }}>{busy ? 'Mengaktifkan…' : 'Aktifkan Notifikasi'}</button>
      <button className="rounded-xl border border-line px-4 py-2 text-sm" disabled={busy} onClick={dismiss}>Nanti Saja</button>
    </div>
  </Modal>;
}

export default function PushSettings() {
  const { user } = useAuth();
  const [config, setConfig] = useState<PushConfig|null>(null), [prefs, setPrefs] = useState<PushPreferences|null>(null);
  const [devices, setDevices] = useState<PushDevice[]>([]), [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true), [message, setMessage] = useState('');
  const [permission, setPermission] = useState(pushPermission());
  const [recoverable, setRecoverable] = useState(false), [confirmRecovery, setConfirmRecovery] = useState(false);
  const [diagnostic, setDiagnostic] = useState(false), [trace, setTrace] = useState(getPushDiagnostics());
  const [inspection, setInspection] = useState<PushInspection|null>(null);
  async function load() {
    const c = await accountRequest<PushConfig>('/push/config'); setConfig(c);
    if (c.enabled) {
      const [p,d] = await Promise.all([accountRequest<PushPreferences>('/push/preferences'), accountRequest<PushDevice[]>('/push/devices')]);
      setPrefs(p); setDevices(d);
    }
    setPermission(pushPermission());
  }
  useEffect(() => { void load().catch(e => setMessage(e.message)).finally(() => setLoading(false)); }, [user?.id]);
  useEffect(() => {
    const update = () => setPermission(pushPermission());
    window.addEventListener('focus',update); return () => window.removeEventListener('focus',update);
  },[]);
  async function act(task: () => Promise<unknown>, success: string) {
    setBusy(true); setMessage(''); setRecoverable(false);
    try { await task(); await load(); setMessage(success); }
    catch(e) {
      setMessage(e instanceof Error ? e.message : 'Perubahan gagal.');
      setRecoverable(e instanceof PushRegistrationError && e.recoverable);
    }
    finally { setBusy(false); setPermission(pushPermission()); setTrace(getPushDiagnostics()); }
  }
  async function diagnose() {
    setBusy(true);
    try { setInspection(await inspectPush()); setMessage('Diagnostik selesai. Ringkasan di bawah tidak memuat token, endpoint subscription, atau key.'); }
    catch { setMessage('Diagnostik belum selesai. Periksa koneksi lalu coba lagi.'); }
    finally { setBusy(false); setTrace(getPushDiagnostics()); }
  }
  return <Card className="mb-5">
    <CardTitle title="Notifikasi perangkat" hint="Atur peringatan StockPilot AI pada perangkat Anda." />
    <p className="text-sm">Izin browser: <b>{({default:'Belum diminta',granted:'Diizinkan',denied:'Diblokir',unsupported:'Belum didukung'})[permission]}</b></p>
    <p className="mt-1 text-sm">Status: {prefs?.push_enabled ? 'Push akun aktif' : 'Push belum aktif'} · {binding()?.user === user?.id ? 'Perangkat ini terhubung' : 'Perangkat ini belum terhubung'}</p>
    {permission === 'denied' && <p className="mt-3 text-sm text-ink/65">Buka pengaturan situs pada ikon di samping alamat browser, lalu izinkan Notifikasi. Setelah itu kembali ke halaman ini.</p>}
    {permission === 'unsupported' && <p className="mt-3 text-sm text-ink/65">Web Push belum tersedia di browser ini. Notification Center tetap dapat digunakan.</p>}
    {loading ? <p role="status" className="mt-3">Memuat pengaturan…</p> : !config?.enabled ? <p className="mt-3 text-sm text-ink/65">Notifikasi perangkat belum diaktifkan oleh pengelola.</p> : <>
      <div className="mt-4 flex flex-wrap gap-3">
        <button className={button} disabled={busy || permission==='unsupported' || permission==='denied'} onClick={() => {
          if (!user) return;
          // Start permission request directly in the click handler.
          const activation = enablePush(user.id);
          void act(() => activation, 'Perangkat berhasil dihubungkan.');
        }}>Hubungkan perangkat ini</button>
        <button className="rounded-xl border border-line px-4 py-2 text-sm" disabled={busy} onClick={() => void act(() => cleanupPush(), 'Perangkat ini dilepaskan.')}>Lepaskan perangkat ini</button>
      </div>
      {prefs && <fieldset disabled={busy} className="mt-4 grid gap-3 sm:grid-cols-2"><legend className="mb-3 font-semibold">Jenis notifikasi</legend>
        {(Object.keys(labels) as (keyof PushPreferences)[]).map(key => <label key={key} className="flex items-center gap-3 text-sm">
          <input type="checkbox" checked={prefs[key]} onChange={e => void act(() => accountRequest('/push/preferences', {method:'PATCH', body:JSON.stringify({[key]:e.target.checked})}), 'Preferensi disimpan.')} />{labels[key]}
        </label>)}
      </fieldset>}
      <h3 className="mb-2 mt-5 font-semibold">Perangkat terhubung</h3>
      {!devices.length && <p className="text-sm text-ink/60">Belum ada perangkat terhubung.</p>}
      {devices.map(device => <div key={device.id} className="flex flex-wrap items-center justify-between gap-3 border-t border-line py-3 text-sm">
        <div><b>{device.device_name}</b><p className="text-ink/60">{device.browser} · {device.platform}</p><p className="text-xs text-ink/60">Terakhir aktif: {new Date(device.last_seen_at).toLocaleString('id-ID')}</p></div>
        <div className="flex gap-3"><button disabled={busy} className="text-teal" onClick={() => void act(() => accountRequest('/push/test',{method:'POST',body:JSON.stringify({id:device.id})}), 'Percobaan masuk antrean pengiriman. Tunggu jadwal pengiriman berikutnya.')}>Kirim percobaan</button>
          <button disabled={busy} className="text-alert" onClick={() => void act(async () => {
            await accountRequest('/push/devices/'+device.id,{method:'DELETE'});
            if(binding()?.device===device.id) await cleanupPush(false);
          }, 'Perangkat dihapus.')}>Hapus</button></div>
      </div>)}
    </>}
    {message && <p role="status" className="mt-3 text-sm">{message}</p>}
    {recoverable && <button className="mt-3 rounded-xl border border-line px-4 py-2 text-sm font-semibold" disabled={busy} onClick={() => setConfirmRecovery(true)}>Pulihkan perangkat ini</button>}
    {confirmRecovery && <Modal narrow title="Pulihkan subscription perangkat ini?" onClose={() => { if (!busy) setConfirmRecovery(false); }}>
      <p className="text-sm text-ink/70">Pemulihan memeriksa ulang status subscription. Hanya subscription kedaluwarsa, tidak lengkap, key berbeda, atau konflik kepemilikan yang masih ditolak backend yang akan dilepas dari browser ini. Perangkat lain tetap terhubung.</p>
      <p className="mt-2 text-sm text-ink/70">Subscription yang masih valid untuk akun ini akan dipakai kembali. VAPID key dan data situs tidak diganti.</p>
      <div className="mt-4 flex flex-wrap gap-3">
        <button className={button} disabled={busy} onClick={() => {
          if (!user) return;
          setConfirmRecovery(false);
          const activation = enablePush(user.id,{recover:true});
          void act(() => activation,'Perangkat berhasil dihubungkan setelah pemeriksaan pemulihan.');
        }}>Konfirmasi pemulihan</button>
        <button className="rounded-xl border border-line px-4 py-2 text-sm" disabled={busy} onClick={() => setConfirmRecovery(false)}>Batal</button>
      </div>
    </Modal>}
    <details className="mt-5 text-sm">
      <summary className="cursor-pointer font-semibold">Diagnostik registrasi notifikasi</summary>
      <p className="mt-2 text-ink/65">Aktifkan mode ini, lalu coba Hubungkan perangkat. Kode tahap membedakan kegagalan browser push, Service Worker, public key, koneksi, dan backend. Diagnostik tidak menghapus subscription atau mengirim notifikasi.</p>
      <label className="mt-3 flex items-center gap-2"><input type="checkbox" checked={diagnostic} onChange={e => {
        setDiagnostic(e.target.checked); setPushDiagnosticMode(e.target.checked); setTrace(getPushDiagnostics()); setInspection(null);
      }} />Mode diagnostik aman</label>
      {diagnostic && <>
        <button className="mt-3 rounded-xl border border-line px-4 py-2" disabled={busy} onClick={() => void diagnose()}>Periksa tanpa mendaftar ulang</button>
        <pre tabIndex={0} aria-label="Ringkasan diagnostik aman" className="mt-3 max-h-96 overflow-auto rounded-xl bg-paper p-3 text-xs">{JSON.stringify({inspection,registration:trace},null,2)}</pre>
        <p className="mt-2 text-xs text-ink/65">Jika PUSH_SERVICE_ERROR tetap muncul sesudah public key dan Service Worker valid, simpan ringkasan ini bersama versi Chrome dari menu Tentang Chrome. Pesan itu sendiri belum membuktikan gangguan jaringan atau key yang rusak.</p>
      </>}
    </details>
    <details className="mt-5 text-sm text-ink/65"><summary className="cursor-pointer font-semibold">Pasang aplikasi & bantuan perangkat</summary>
      <p className="mt-2">Android: menu Chrome → Tambahkan ke layar utama / Instal aplikasi. Windows: gunakan ikon instal pada Chrome atau Edge.</p>
      <p className="mt-2">iPhone/iPad: buka dengan Safari, Bagikan → Tambahkan ke Layar Utama, lalu buka aplikasi dari ikon tersebut. Web Push memerlukan iOS/iPadOS 16.4 atau lebih baru yang mendukungnya.</p>
      <p className="mt-2">Pengiriman saat tab ditutup atau layar terkunci bergantung pada izin sistem, koneksi, penghemat baterai, dan pengaturan browser. Transaksi inventaris memerlukan koneksi internet.</p>
    </details>
  </Card>;
}

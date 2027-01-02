import { useEffect, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { useAuth } from "../lib/auth";
import { accountRequest } from "../lib/accounts";

export default function NotificationBell() {
  const { user } = useAuth();
  const { pathname } = useLocation();
  const [unread, setUnread] = useState(0);
  useEffect(() => {
    setUnread(0);
    if (!user || user.role === "Staf") return;
    let alive = true;
    const load = () => accountRequest<{ unread: number }>("/notifications?limit=1")
      .then((r) => { if (alive) setUnread(r.unread); })
      .catch(() => { /* lencana disembunyikan; halaman notifikasi menampilkan galatnya */ });
    void load();
    const timer = window.setInterval(load, 60000);
    window.addEventListener("notifications-changed", load);
    return () => { alive = false; clearInterval(timer); window.removeEventListener("notifications-changed", load); };
  }, [pathname, user]);
  return (
    <Link to="/notifikasi" aria-label={unread ? `Notifikasi, ${unread} belum dibaca` : "Notifikasi"} className="relative rounded-xl bg-surface p-2 shadow-sm">
      <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 9a6 6 0 0 1 12 0c0 6 2 7 2 7H4s2-1 2-7M10 20h4" /></svg>
      {unread > 0 && <span className="absolute -right-1.5 -top-1.5 min-w-5 rounded-full bg-alert px-1 text-center text-xs font-bold leading-5 text-white">{unread > 99 ? "99+" : unread}</span>}
    </Link>
  );
}
// Web hanya bisa menebak jenis perangkat. Metode yang benar-benar dipakai ditentukan sistem HP/laptop.
const ua = navigator.userAgent;
// iPad di Safari terbaca sebagai Mac, bedanya layar sentuh.
const isIpad = /Macintosh/.test(ua) && navigator.maxTouchPoints > 1;

export const biometricMethods = /iPhone|iPod/.test(ua) ? ["Aktifkan Face ID"]
  : isIpad ? ["Aktifkan Face ID / Touch ID"]
  : /Macintosh/.test(ua) ? ["Aktifkan Touch ID"]
  : /Android/.test(ua) ? ["Aktifkan sidik jari"]
  : ["Aktifkan wajah (Windows Hello)", "Aktifkan sidik jari"];

export const biometricName = /iPhone|iPod/.test(ua) ? "Face ID"
  : isIpad ? "Face ID atau Touch ID"
  : /Macintosh/.test(ua) ? "Touch ID"
  : /Android/.test(ua) ? "sidik jari"
  : "wajah atau sidik jari";
"""Conversation handling for the assistant: message routing, built-in replies and answers."""
import re
from decimal import Decimal

SYSTEM_PROMPT = (
    "Nama Anda Stokie, asisten AI di aplikasi pengelolaan stok toko. Jawab dalam bahasa Indonesia "
    "yang santai, sopan, dan ringkas, tanpa markdown. Sapaan, pertanyaan tentang aplikasi, dan pertanyaan "
    "umum dijawab langsung dengan teks. Kemampuan Anda: memeriksa stok dan batch kedaluwarsa, merangkum "
    "penjualan dan pergerakan stok, meringkas pengadaan, dan menyiapkan preview draft pembelian yang baru "
    "disimpan setelah dikonfirmasi pengguna. Jika pertanyaan butuh data toko, panggil select_analyses. "
    "Jangan pernah mengarang angka, nama produk, atau data toko. Anda tidak melihat isi data toko saat "
    "menjawab dengan teks, jadi jangan menulis 'berdasarkan data' atau menyimpulkan kondisi toko. Untuk "
    "permintaan saran atau rekomendasi tentang toko, panggil select_analyses."
)

HELP = (
    "Saya Stokie, asisten stok toko Anda. Saya bisa:\n"
    "• cek stok menipis atau stok satu produk\n"
    "• cek batch yang kedaluwarsa atau hampir kedaluwarsa\n"
    "• merangkum penjualan, pergerakan stok, dan pengadaan\n"
    "• menyiapkan rencana belanja (draft baru disimpan setelah Anda konfirmasi)\n"
    "Coba tulis: \"stok apa yang menipis?\""
)
REPLIES = {
    "greeting": "Halo! Saya Stokie. Mau cek stok, penjualan, batch kedaluwarsa, atau bikin rencana belanja?",
    "thanks": "Sama-sama! Kalau ada lagi yang mau dicek, tulis saja.",
    "help": HELP,
    "unknown": "Maaf, saya belum paham maksudnya.\n" + HELP,
}

FILLERS = re.compile(r"\b(?:dong|donk|sih|ya|yah|deh|kak|min|bang|mas|mbak|bro|nih|tuh|gan|kok|nya)\b")
GREETING = re.compile(
    r"(?:h+a+l+o+|hai+|hi+|hello|hey|hei|p|pagi|siang|sore|malam|selamat (?:pagi|siang|sore|malam)|"
    r"assalamualaikum|apa kabar|tes+|test)(?: (?:stokie|stockpilot|ai|admin|semua|juga))*(?: apa kabar)?")
THANKS = re.compile(r"(?:terima ?kasih|makasih|makasi|thanks|thank you|thx|ok|oke|okay|sip|siap|mantap)"
                    r"(?: (?:banyak|ok|oke|makasih|sip))*")
ABOUT = re.compile(
    r"(?:(?:ini|itu|aplikasi ini|web ini|stokie|stockpilot|kamu|lu|lo|anda) )?(?:(?:buat|untuk) apa(?: ini| aja| saja)?|"
    r"apa(?: ini| itu)?|siapa|bisa (?:bantu )?apa(?: aja| saja)?|fungsi(?:nya)? apa)|"
    r"apa (?:ini|itu)(?: stockpilot| stokie)?|(?:siapa|apa) (?:kamu|lu|lo|anda|stokie)|(?:kamu|lu|lo|anda) (?:bisa|dapat) .{0,15}apa(?: aja| saja)?|"
    r"(?:bantuan|help|menu|cara pakai(?:nya)?|bisa bantu apa(?: aja| saja)?)")
DATA = re.compile(
    r"\b(?:stok|stock|produk|barang|sku|batch|expiry|expired|kedaluwarsa|kadaluarsa|kadaluwarsa|basi|penjualan|"
    r"terjual|laku|omzet|pendapatan|revenue|supplier|pemasok|pengadaan|penerimaan|po|pergerakan|mutasi|"
    r"restok|restock|reorder|belanja|rencana|draft|anggaran|budget|prediksi|forecast|coverage|sisa|habis|menipis|berapa)\b")
REFERS_BACK = re.compile(r"\b(?:itu|tersebut|tadi|sebelumnya|pertama|lanjut|lanjutkan)\b")


def normalize(text: str) -> str:
    text = re.sub(r"[^\w\s]", " ", text.lower())
    return " ".join(FILLERS.sub(" ", text).split())


def classify(body) -> str:
    """Return greeting, thanks, help, data or unknown."""
    if body.items or body.budget is not None or body.product or body.supplier or body.supplier_id or body.follow_up_run_id:
        return "data"
    text = normalize(body.instruction)
    for kind, pattern in (("greeting", GREETING), ("thanks", THANKS), ("help", ABOUT)):
        if pattern.fullmatch(text):
            return kind
    return "data" if DATA.search(text) else "unknown"


def fallback(kind: str) -> str:
    return REPLIES.get(kind, REPLIES["unknown"])


def refers_back(instruction: str) -> bool:
    return bool(REFERS_BACK.search(instruction.lower()))


def rupiah(value) -> str:
    whole, fraction = f"{Decimal(str(value)):,.2f}".split(".")
    return "Rp" + whole.replace(",", ".") + ("" if fraction == "00" else "," + fraction)


def listing(lines: list[str], total: int) -> str:
    text = "\n".join("• " + line for line in lines)
    return text + (f"\n• dan {total - len(lines)} produk lainnya" if total > len(lines) else "")


def stock_line(row) -> str:
    return f"{row.name}: {row.stock} {row.unit} (minimum {row.minimum})"


def batch_line(row) -> str:
    return f"{row.name}: {row.expired_units} kedaluwarsa, {row.near_expiry_units} hampir kedaluwarsa"


def mentioned(findings, question: str):
    """Products the question names, by SKU, full name or the words of the name."""
    text = " " + normalize(question) + " "
    exact = [row for row in findings
             if f" {normalize(row.sku)} " in text or f" {normalize(row.name)} " in text]
    if exact:
        return exact
    generic = {"stok", "produk", "barang", "batch", "dan", "yang"}
    scored = []
    for row in findings:
        words = {w for w in normalize(row.name).split() if len(w) > 2 and not w.isdigit()} - generic
        score = sum(f" {w} " in text for w in words)
        if score:
            scored.append((score, row))
    best = max((score for score, _ in scored), default=0)
    return [row for score, row in scored if score == best]


def summarize(result, question: str = "") -> str:
    parts: list[str] = []
    text = normalize(question)
    rows = result.findings
    named = mentioned(rows, question) if rows and result.intent != "planning" else []
    if named:
        for row in named[:5]:
            note = {"habis": "Stoknya habis.", "rendah": "Stoknya menipis.", "aman": "Stoknya aman."}[row.status]
            parts.append(f"{stock_line(row)}. {note} Terjual {row.recorded_units} dalam periode tercatat.")
            if row.expired_units or row.near_expiry_units:
                parts.append("Perhatikan batch: " + batch_line(row) + ".")
    elif rows and result.intent == "expiry":
        expiring = [r for r in rows if r.expired_units or r.near_expiry_units]
        if expiring:
            parts.append(f"Ada {len(expiring)} produk yang batch-nya perlu dicek:")
            parts.append(listing([batch_line(r) for r in expiring[:6]], len(expiring)))
        else:
            parts.append(f"Aman. Dari {len(rows)} produk, tidak ada batch kedaluwarsa atau hampir kedaluwarsa.")
    elif rows and result.intent == "sales":
        sold = [r for r in rows if r.recorded_units]
        if sold:
            parts.append("Produk paling laku:")
            parts.append(listing([f"{r.name}: {r.recorded_units} {r.unit}" for r in sold[:5]], min(len(sold), 5)))
        else:
            parts.append("Belum ada penjualan produk yang tercatat pada periode ini.")
    elif rows and result.intent not in ("revenue", "procurement", "movements"):
        attention = [r for r in rows if r.status != "aman"]
        if attention:
            parts.append(f"Dari {len(rows)} produk, {len(attention)} perlu diperhatikan:")
            parts.append(listing([stock_line(r) for r in attention[:6]], len(attention)))
        else:
            parts.append(f"Stok aman. {len(rows)} produk diperiksa dan tidak ada yang di bawah minimum.")
        expiring = [r for r in rows if r.expired_units or r.near_expiry_units]
        if expiring:
            parts.append(f"Selain itu, {len(expiring)} produk punya batch kedaluwarsa atau hampir kedaluwarsa.")
    if result.revenue:
        parts.append(f"Penjualan {result.context.days} hari terakhir: {rupiah(result.revenue.total)} "
                     f"dari {result.revenue.recorded_transactions} transaksi.")
    if result.movement_total is not None:
        parts.append(f"Ada {result.movement_total} pergerakan stok dalam {result.context.days} hari.")
    if result.procurement and (result.intent == "procurement" or "po" in text.split()):
        parts.append(f"Pengadaan: {result.procurement.orders} PO pada {result.procurement.created_from} sampai "
                     f"{result.procurement.created_through}. Nilai sisa yang disetujui "
                     f"{rupiah(result.procurement.outstanding_approved_value)}.")
    if result.suggestions:
        parts.append(f"Saya siapkan preview belanja {len(result.suggestions)} item, estimasi "
                     f"{rupiah(result.estimate or 0)}. Belum disimpan sebagai draft.")
    if result.held and result.intent == "planning":
        parts.append(f"{len(result.held)} item belum bisa dimasukkan. Alasannya ada di rincian.")
    elif result.held:
        parts.append(" ".join(row.reason for row in result.held[:3]))
    if not parts:
        failed = any(step.status == "failed" for step in result.plan)
        return ("Data toko belum bisa diambil. Coba lagi sebentar." if failed
                else "Saya tidak menemukan data yang cocok. Coba sebutkan nama produk atau periodenya.")
    return "\n".join(parts)

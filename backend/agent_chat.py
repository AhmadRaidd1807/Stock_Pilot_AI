"""Conversation handling for the assistant: message routing, built-in replies and answers."""
import re
from decimal import Decimal

SYSTEM_PROMPT = (
    "Nama Anda Stokie, asisten AI di aplikasi pengelolaan stok toko. Jawab dalam bahasa Indonesia "
    "yang santai, sopan, dan ringkas, tanpa markdown. Anda hanya melayani sapaan, cara memakai aplikasi "
    "ini, dan hal seputar toko. Kemampuan Anda: memeriksa stok, harga, dan batch kedaluwarsa, merangkum "
    "penjualan dan pergerakan stok, meringkas pengadaan, dan menyiapkan preview draft pembelian yang baru "
    "disimpan setelah dikonfirmasi pengguna. Untuk pertanyaan di luar itu, termasuk saran atau kritik "
    "tentang fitur asisten atau aplikasi, jangan panggil alat apa pun. Jawab: 'Mohon maaf, saya belum "
    "bisa bantu soal itu. Coba tanya soal stok, penjualan, kedaluwarsa, atau pengadaan.' Jika pertanyaan "
    "butuh data toko, termasuk saran belanja atau stok, panggil select_analyses. Jangan pernah mengarang "
    "angka, nama produk, atau data toko. Anda tidak melihat isi data toko saat menjawab dengan teks."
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
    "feedback": ("Mohon maaf, saya belum bisa bantu soal itu. Coba tanya soal stok, penjualan, "
                 "kedaluwarsa, atau pengadaan."),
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
    r"restok|restock|reorder|belanja|draft|anggaran|budget|prediksi|forecast|coverage|menipis|"
    r"stoknya|harganya|untungnya|keuntungan)\b")
# Kata yang juga sering muncul di obrolan biasa ("gua habis putus").
WEAK_DATA = re.compile(r"\b(?:berapa|habis|sisa|harga|untung|laba|rencana)\b")
FEEDBACK = re.compile(r"\b(?:saran|kritik|masukan|kurang|kekurangan)\b")
ABOUT_AI = re.compile(r"\b(?:ai|asisten|stokie|fitur|fiturnya)\b")
PRICE = re.compile(r"\b(?:harga|harganya|untung|untungnya|laba|keuntungan|margin)\b")
REFERS_BACK = re.compile(r"\b(?:itu|tersebut|tadi|sebelumnya|pertama|lanjut|lanjutkan)\b")


def normalize(text: str) -> str:
    text = re.sub(r"[^\w\s]", " ", text.lower())
    return " ".join(FILLERS.sub(" ", text).split())


def classify(body) -> str:
    """Return greeting, thanks, help, feedback, data, ambiguous or unknown."""
    if body.items or body.budget is not None or body.product or body.supplier or body.supplier_id or body.follow_up_run_id:
        return "data"
    text = normalize(body.instruction)
    for kind, pattern in (("greeting", GREETING), ("thanks", THANKS), ("help", ABOUT)):
        if pattern.fullmatch(text):
            return kind
    if FEEDBACK.search(text) and ABOUT_AI.search(text) and not DATA.search(text):
        return "feedback"
    if DATA.search(text):
        return "data"
    return "ambiguous" if WEAK_DATA.search(text) else "unknown"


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


def price_answer(rows, text: str) -> str:
    if not rows:
        hint = "Sebutkan nama produknya, misalnya: harga Masako berapa."
        if re.search(r"\b(?:untung|untungnya|laba)\b", text):
            return "Total laba belum dihitung di aplikasi ini. Yang bisa saya cek selisih harga per produk. " + hint
        return hint
    lines = []
    for row in rows[:5]:
        buy = rupiah(row.buy_price) if row.buy_price is not None else "belum tersedia"
        sell = rupiah(row.sell_price) if row.sell_price is not None else "belum diisi"
        line = f"{row.name}: harga beli {buy}, harga jual {sell}."
        if row.buy_price is not None and row.sell_price is not None:
            gap = Decimal(row.sell_price) - Decimal(row.buy_price)
            line += (f" Selisih {rupiah(gap)} per {row.unit}." if gap >= 0
                     else f" Harga jual di bawah harga beli, rugi {rupiah(-gap)} per {row.unit}.")
        lines.append(line)
    return "\n".join(lines)


def reason_line(row, days: int) -> str:
    text = f"{row.name}: stok {row.stock} {row.unit}, minimum {row.minimum}"
    text += f", jadi kurang {row.minimum - row.stock}." if row.stock < row.minimum else "."
    text += f" Tercatat terjual {row.recorded_units} dalam {days} hari."
    text += (f" Ada {row.ordered_remaining} {row.unit} yang sudah dipesan dan belum diterima."
             if row.ordered_remaining else " Belum ada pesanan berjalan.")
    return text + " Penyebab pastinya perlu dicek di halaman Pergerakan stok."


def summarize(result, question: str = "", earlier: list[str] | None = None, period: str | None = None) -> str:
    parts: list[str] = []
    text = normalize(question)
    rows = result.findings
    named = mentioned(rows, question) if rows and result.intent != "planning" else []
    asks_price = bool(PRICE.search(text))
    asks_why = bool(re.search(r"\b(?:kenapa|mengapa|knp)\b", text))
    follow_up = asks_price or asks_why or bool(re.search(r"\b(?:itu|tadi|tersebut|stoknya)\b", text))
    if not named and rows and follow_up:
        # "harganya berapa?" menunjuk produk yang disebut di pesan sebelumnya.
        named = next((found for found in (mentioned(rows, old) for old in reversed(earlier or [])) if found), [])
    if asks_price and rows and result.intent != "planning":
        return price_answer(named, text)
    if asks_why and named:
        parts.extend(reason_line(row, result.context.days) for row in named[:3])
    elif named:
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
        if period and result.revenue:
            names = {row.product_id: row for row in rows}
            top = [(names[item.product_id], item.recorded_units) for item in result.revenue.top_products
                   if item.product_id in names]
            if top:
                top.sort(key=lambda pair: -pair[1])
                parts.append(f"Produk paling laku {period}:")
                parts.append(listing([f"{r.name}: {units} {r.unit}" for r, units in top[:5]], min(len(top), 5)))
        elif sold:
            parts.append("Produk paling laku:")
            parts.append(listing([f"{r.name}: {r.recorded_units} {r.unit}" for r in sold[:5]], min(len(sold), 5)))
        else:
            parts.append("Belum ada penjualan produk yang tercatat pada periode ini.")
    elif rows and result.intent not in ("revenue", "procurement", "movements"):
        attention = [r for r in rows if r.status != "aman"]
        if attention:
            if re.search(r"\b(?:duluan|prioritas|mendesak|dulu)\b", text):
                parts.append(f"Paling mendesak: {stock_line(attention[0])}.")
            parts.append(f"Dari {len(rows)} produk, {len(attention)} perlu diperhatikan:")
            parts.append(listing([stock_line(r) for r in attention[:6]], len(attention)))
        else:
            parts.append(f"Stok aman. {len(rows)} produk diperiksa dan tidak ada yang di bawah minimum.")
        expiring = [r for r in rows if r.expired_units or r.near_expiry_units]
        if expiring:
            parts.append(f"Selain itu, {len(expiring)} produk punya batch kedaluwarsa atau hampir kedaluwarsa.")
    if result.revenue:
        parts.append(f"Penjualan {period or f'{result.context.days} hari terakhir'}: {rupiah(result.revenue.total)} "
                     f"dari {result.revenue.recorded_transactions} transaksi.")
    if result.movement_total is not None:
        parts.append(f"Ada {result.movement_total} pergerakan stok "
                     f"{period or f'dalam {result.context.days} hari'}.")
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
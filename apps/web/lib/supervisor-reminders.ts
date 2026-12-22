import type { SupervisorAttentionGroup, SupervisorAttentionItem } from "@/lib/api";

const instruction: Record<string, string> = {
  pack_not_placed: "Mohon segera ditempatkan ke rak, lalu scan raknya.",
  po_pending_rfid: "Mohon scan tag RFID sisanya supaya label bisa dicetak.",
  po_ready_to_print: "Mohon cetak labelnya sekarang.",
  print_failed: "Mohon cetak ulang dari halaman pesanan.",
  tag_inspection: "Mohon periksa tag ini secara fisik dulu.",
  expiry_expired: "Mohon pisahkan dari barang yang masih layak jual, lalu catat sebagai barang dibuang.",
  expiry_soon: "Mohon dahulukan barang ini saat keluar gudang.",
  expiry_missing: "Mohon lengkapi tanggal kedaluwarsanya di halaman pesanan.",
  rack_inactive_stock: "Mohon pindahkan barangnya ke rak yang masih dipakai.",
  product_inactive_stock: "Mohon cek katalog: produk ini sudah tidak aktif, apakah stoknya masih dijual?",
  stocktake_discrepancy: "Mohon buka laporannya dan putuskan tindakannya.",
  stocktake_draft: "Mohon kirim sesi opname ini kalau scan-nya sudah selesai.",
  stocktake_stale: "Mohon jadwalkan opname minggu ini.",
  scan_rejected: "Mohon cek tag atau alat scan yang bermasalah.",
  po_stale: "Mohon cek pesanan ini, ada langkah yang tertahan.",
};

function shortDate(date = new Date()) {
  const day = new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short" }).format(date);
  const time = new Intl.DateTimeFormat("id-ID", { hour: "2-digit", minute: "2-digit" }).format(date);
  return `${day} ${time}`;
}

function bullet(item: SupervisorAttentionItem) {
  const label = item.product_name || item.title;
  const details = [
    item.sku ? `kode ${item.sku}` : "",
    item.pack_number !== null ? `paket #${item.pack_number}` : "",
    item.units !== null ? `${item.units} ${item.base_unit || "pcs"}` : "",
    item.label_code ? `label ${item.label_code}` : "",
    item.rfid_number ? `RFID ...${item.rfid_number.slice(-6)}` : "",
    item.session_number || "",
    item.rack_code ? `rak ${item.rack_code}` : "",
    item.age_days !== null ? `sudah ${item.age_days} hari` : "",
  ].filter(Boolean);
  const fallback = details.length ? details.join(" - ") : item.subtitle;
  return `- ${label}${fallback ? ` - ${fallback}` : ""}`;
}

export function reminderText(group: SupervisorAttentionGroup, maxItems = 6) {
  const shown = group.items.slice(0, maxItems);
  const rest = group.total - shown.length;
  const lines = [`Pengingat gudang (${shortDate()}):`, `${group.title}:`, ...shown.map(bullet)];
  if (rest > 0) lines.push(`- ... dan ${rest} lainnya. Lihat daftar lengkap di dashboard KOMAR.`);
  lines.push(instruction[group.kind] || "Mohon ditindaklanjuti hari ini.", "Terima kasih.");
  return lines.join("\n");
}

export function whatsappUrl(text: string) {
  return `https://wa.me/?text=${encodeURIComponent(text)}`;
}

export async function copyText(text: string) {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Use the fallback below when clipboard permission is unavailable.
    }
  }
  if (typeof document === "undefined") return false;
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.opacity = "0";
  document.body.appendChild(area);
  area.select();
  const ok = document.execCommand("copy");
  document.body.removeChild(area);
  return ok;
}

export const WADAH = ["saldo", "tabungan", "investasi"] as const;
export type Wadah = (typeof WADAH)[number];

export const TIPE_AKUN = ["bank", "ewallet", "tunai", "lainnya"] as const;
export type AkunTipe = (typeof TIPE_AKUN)[number];

export interface Akun {
  id: number;
  nama: string;
  tipe: AkunTipe;
  saldoAwal: number;
  urutan: number;
  aktif: boolean;
}

export type NewAkun = Omit<Akun, "id" | "urutan" | "aktif"> & {
  urutan?: number;
  aktif?: boolean;
};

export type TxTipe =
  | "out"
  | "in"
  | "gaji"
  | "bonus"
  | "tarik"
  | "pindah"
  | "alokasi_gaji"
  | "selisih_gaji"
  | "tambahan_jatah"
  | "geser";

/** Transaksi turunan: dibatalkan bersama induknya dan tidak pernah jadi "catatan terakhir". */
export const TURUNAN: ReadonlySet<TxTipe> = new Set<TxTipe>([
  "alokasi_gaji",
  "selisih_gaji",
  "tambahan_jatah",
]);

export interface Tx {
  id: number;
  tipe: TxTipe;
  nominal: number;
  biayaAdmin: number;
  subPostId: number | null;
  subPostIdTujuan: number | null;
  wadahAsal: Wadah | null;
  wadahTujuan: Wadah | null;
  accountId: number | null;
  accountIdTujuan: number | null;
  tanggal: string; // YYYY-MM-DD (WIB)
  label: string | null;
  tags: string[];
  /** Detail tambahan dari sumber (mis. merchant, lokasi, RRN, biaya admin dari email BSI). */
  detail: Record<string, string | number | null> | null;
  sumber: "kaku" | "ai";
  status: "berlaku" | "batal";
  penggantiDari: number | null;
  indukId: number | null;
  planVersionId: number | null;
  waMessageId: string | null;
}

export type NewTx = Omit<Tx, "id" | "status"> & { status?: Tx["status"] };

export function buatTx(
  p: Partial<NewTx> & Pick<NewTx, "tipe" | "nominal" | "tanggal">,
): NewTx {
  return {
    biayaAdmin: 0,
    subPostId: null,
    subPostIdTujuan: null,
    wadahAsal: null,
    wadahTujuan: null,
    accountId: null,
    accountIdTujuan: null,
    label: null,
    tags: [],
    detail: null,
    sumber: "kaku",
    penggantiDari: null,
    indukId: null,
    planVersionId: null,
    waMessageId: null,
    ...p,
  };
}

export interface Group {
  id: number;
  nama: string;
  urutan: number;
}

export interface SubPost {
  id: number;
  groupId: number;
  nama: string;
  kategori: string | null;
  aktif: boolean;
  urutan: number;
}

export interface AliasRow {
  alias: string;
  subPostId: number;
}

export interface PlanItem {
  tipe: "sub_pos" | "dd" | "tabungan" | "investasi";
  subPostId: number | null;
  nominal: number;
}

export interface PlanVersion {
  id: number;
  nama: string;
  status: "aktif" | "usulan" | "arsip";
  items: PlanItem[];
}

export interface Config {
  tanggalMulai: string | null;
  saldoAwal: number;
  tabunganAwal: number;
  investasiAwal: number;
  ambangGajiGanda: number;
  persenJajan: number;
  gajiPokok: number;
  bonusSubPostId: number | null;
  /** Izin mengirim isi pesan ke provider AI (bisa dicabut dengan "ai off"). */
  aiAktif: boolean;
  /** Tampilkan pratinjau dan minta "ya" sebelum transaksi hasil AI dicatat. */
  aiKonfirmasi: boolean;
  /** Kirim digest WhatsApp mingguan dan peringatan proaktif. */
  digestAktif: boolean;
  /** Kunci minggu ISO terakhir yang sudah dikirim. */
  digestMinggu: string | null;
  /** Tanggal terakhir peringatan harian dikirim. */
  digestHarian: string | null;
  /** Kirim laporan periode terakhir secara terjadwal (F-PREM-06). */
  laporanAktif: boolean;
  /** Frekuensi laporan terjadwal. */
  laporanJadwal: JadwalLaporan;
  /** Kunci periode laporan terakhir yang sudah dikirim. */
  laporanTerakhir: string | null;
  /** Kirim review bulanan otomatis dari AI (F-PREM-07). */
  aiReviewAktif: boolean;
  /** Bulan terakhir yang review-nya sudah dikirim. */
  aiReviewTerakhir: string | null;
}

export type JadwalLaporan = "mingguan" | "bulanan";

export type DebtJenis = "piutang" | "utang";
export type DebtStatus = "aktif" | "lunas" | "batal";

export interface Debt {
  id: number;
  jenis: DebtJenis;
  nama: string;
  nominal: number;
  dibayar: number;
  tanggal: string;
  jatuhTempo: string | null;
  catatan: string | null;
  status: DebtStatus;
}

export type NewDebt = Omit<Debt, "id" | "status"> & { status?: DebtStatus };

export type BungaPeriode = "hari" | "bulan" | "tahun";
export type TenorSatuan = "hari" | "bulan";
export type LoanStatus = "aktif" | "lunas" | "batal";

export interface Loan {
  id: number;
  nama: string;
  pokok: number;
  bungaPersen: number;
  bungaPeriode: BungaPeriode;
  tenor: number;
  tenorSatuan: TenorSatuan;
  biayaAdmin: number;
  tanggal: string;
  jatuhTempo: string;
  catatan: string | null;
  dibayar: number;
  status: LoanStatus;
}

export type NewLoan = Omit<Loan, "id" | "jatuhTempo" | "dibayar" | "status"> & {
  jatuhTempo?: string;
  dibayar?: number;
  status?: LoanStatus;
};

export type GoalStatus = "aktif" | "selesai" | "batal";

export interface SavingGoal {
  id: number;
  nama: string;
  targetNominal: number;
  terkumpul: number;
  tanggal: string;
  targetTanggal: string | null;
  catatan: string | null;
  status: GoalStatus;
}

export type NewSavingGoal = Omit<SavingGoal, "id" | "status" | "terkumpul"> & {
  terkumpul?: number;
  status?: GoalStatus;
};

export interface State {
  config: Config;
  accounts: Akun[];
  groups: Group[];
  subPosts: SubPost[];
  aliases: AliasRow[];
  plans: PlanVersion[];
  txs: Tx[];
  debts: Debt[];
  loans: Loan[];
  goals: SavingGoal[];
}

export interface ProfilAkun {
  nama: string | null;
  email: string;
  telepon: string | null;
  tanggalLahir: string | null;
  avatar: string | null;
  punyaPassword: boolean;
  duaFaktorAktif: boolean;
  providers: string[];
}

export interface Pending {
  id: number;
  jenis: string;
  payload: Record<string, unknown>;
  kedaluwarsaPada: number; // epoch ms
}

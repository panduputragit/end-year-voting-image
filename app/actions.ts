"use server";

import { cookies } from "next/headers";
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { revalidatePath } from "next/cache";
import { connection } from "next/server";
import { isUploadClosed } from "./upload-status";

type Gender = "female" | "male";
type ImageRecord = {
  id: string;
  file: string;
  title: string;
  // ponytail: images uploaded before gender existed have no gender and cannot win; backfill by hand in data/images.json.
  gender?: Gender;
  createdAt: string;
  votes: number;
};
type VoteRecord = { image_id: string | null; category: string };
type DbUpload = { id: number };
type SiteSettings = { votingDeadline: string | null; uploadClosed?: boolean; uploadDeadline?: string | null; winners?: Partial<Record<Gender, string>> };
type DbImage = { id: string; file: string; title: string; gender: Gender | null; created_at: string };
type DbSettings = { voting_deadline: string | null; upload_closed: boolean; upload_deadline: string | null; winners: Partial<Record<Gender, string>> | null };

function config() {
  const local = process.env.NODE_ENV !== "production";
  const url = (local ? process.env.SUPABASE_URL_LOCAL : process.env.SUPABASE_URL)?.replace(/\/$/, "");
  const key = local ? process.env.SUPABASE_SECRET_KEY_LOCAL : process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) throw new Error(`Supabase ${local ? "local" : "production"} is not configured.`);
  return { url, key };
}
async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const { url, key } = config();
  const headers = new Headers(init.headers);
  headers.set("apikey", key);
  headers.set("Authorization", `Bearer ${key}`);
  const response = await fetch(`${url}${path}`, { ...init, headers, cache: "no-store" });
  if (!response.ok) {
    const detail = (await response.text()).slice(0, 500);
    throw new Error(`Supabase request failed (${response.status}): ${detail}`);
  }
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}
async function rows<T>(table: string, query: string): Promise<T[]> {
  const all: T[] = [];
  for (let offset = 0;; offset += 1000) {
    const page = await request<T[]>(`/rest/v1/${table}?${query}&limit=1000&offset=${offset}`);
    all.push(...page);
    if (page.length < 1000) return all;
  }
}
async function readSettings(): Promise<SiteSettings> {
  const result = await request<DbSettings[]>("/rest/v1/site_settings?id=eq.true&select=voting_deadline,upload_closed,upload_deadline,winners");
  if (!result[0]) throw new Error("Missing site settings.");
  const s = result[0];
  return { votingDeadline: s.voting_deadline, uploadClosed: s.upload_closed, uploadDeadline: s.upload_deadline, winners: s.winners ?? {} };
}
async function writeSettings(patch: Partial<SiteSettings>) {
  const body: Record<string, unknown> = {};
  if ("votingDeadline" in patch) body.voting_deadline = patch.votingDeadline;
  if ("uploadClosed" in patch) body.upload_closed = patch.uploadClosed;
  if ("uploadDeadline" in patch) body.upload_deadline = patch.uploadDeadline;
  if ("winners" in patch) body.winners = patch.winners;
  await request("/rest/v1/site_settings?id=eq.true", { method: "PATCH", headers: { "Content-Type": "application/json", Prefer: "return=minimal" }, body: JSON.stringify(body) });
}
async function loadImages(): Promise<ImageRecord[]> {
  const [images, votes] = await Promise.all([
    rows<DbImage>("images", "select=id,file,title,gender,created_at&order=created_at.asc,id.asc"),
    rows<{ image_id: string | null }>("votes", "select=image_id&order=id.asc"),
  ]);
  const counts = new Map<string, number>();
  for (const vote of votes) if (vote.image_id) counts.set(vote.image_id, (counts.get(vote.image_id) ?? 0) + 1);
  return images.map(image => ({ id: image.id, file: image.file, title: image.title, gender: image.gender ?? undefined, createdAt: image.created_at, votes: counts.get(image.id) ?? 0 }));
}
const maxSize = 20 * 1024 * 1024;
const mimeExtensions: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};
const adminPassword = process.env.ADMIN_PASSWORD;
const adminSecret = process.env.ADMIN_SECRET || adminPassword;
function isAdminToken(token: string | undefined) {
  if (!adminSecret || !token || !/^[a-f0-9]{64}$/.test(token)) return false;
  const expected = createHmac("sha256", adminSecret).update("yearbook-admin").digest();
  return timingSafeEqual(Buffer.from(token, "hex"), expected);
}
async function identifyImage(buffer: Buffer): Promise<string | null> {
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff)
    return "image/jpeg";
  if (
    buffer.length >= 8 &&
    buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
  )
    return "image/png";
  if (
    buffer.length >= 12 &&
    buffer.toString("ascii", 0, 4) === "RIFF" &&
    buffer.toString("ascii", 8, 12) === "WEBP"
  )
    return "image/webp";
  return null;
}

export async function adminLogin(formData: FormData) {
  const password = formData.get("password");
  if (!adminPassword || typeof password !== "string" || password.length > 256)
    return { error: "Admin login is not configured or password is invalid." };
  const submitted = createHmac("sha256", adminPassword).update(password).digest();
  const expected = createHmac("sha256", adminPassword).update(adminPassword).digest();
  if (!timingSafeEqual(submitted, expected)) return { error: "Invalid admin password." };
  if (!adminSecret) return { error: "Admin login is not configured." };
  const token = createHmac("sha256", adminSecret).update("yearbook-admin").digest("hex");
  (await cookies()).set("admin", token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    path: "/",
    maxAge: 60 * 60 * 8,
  });
  revalidatePath("/admin");
  return { success: true };
}

export async function adminLogout() {
  (await cookies()).delete("admin");
  revalidatePath("/admin");
}

export async function setUploadDeadline(formData: FormData) {
  if (!isAdminToken((await cookies()).get("admin")?.value)) return { error: "Unauthorized." };
  const value = formData.get("deadline");
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value))
    return { error: "Pilih tanggal dan jam yang valid." };
  const time = new Date(value).getTime();
  if (!Number.isFinite(time) || time <= Date.now()) return { error: "Waktu penutupan harus di masa depan." };
  if (isUploadClosed(await readSettings())) return { error: "Buka upload foto terlebih dahulu." };
  await writeSettings({ uploadDeadline: new Date(time).toISOString(), uploadClosed: false });
  revalidatePath("/");
  revalidatePath("/admin");
  return { success: true };
}

export async function clearUploadDeadline() {
  if (!isAdminToken((await cookies()).get("admin")?.value)) return { error: "Unauthorized." };
  await writeSettings({ uploadDeadline: null, uploadClosed: false });
  revalidatePath("/");
  revalidatePath("/admin");
  return { success: true };
}

export async function closeUpload() {
  if (!isAdminToken((await cookies()).get("admin")?.value)) return { error: "Unauthorized." };
  await writeSettings({ uploadDeadline: new Date().toISOString(), uploadClosed: false });
  revalidatePath("/");
  revalidatePath("/admin");
  return { success: true };
}

export async function closeVoting() {
  if (!isAdminToken((await cookies()).get("admin")?.value)) return { error: "Unauthorized." };
  await writeSettings({ votingDeadline: new Date().toISOString() });
  revalidatePath("/");
  revalidatePath("/admin");
  return { success: true };
}

export async function setVotingDeadline(formData: FormData) {
  if (!isAdminToken((await cookies()).get("admin")?.value)) return { error: "Unauthorized." };
  const value = formData.get("deadline");
  if (
    value !== "" &&
    (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value))
  )
    return { error: "Pilih tanggal dan jam yang valid." };
  if (typeof value === "string" && value) {
    const date = new Date(value);
    if (!Number.isFinite(date.getTime()) || date.getTime() <= Date.now())
      return { error: "Waktu penutupan harus di masa depan." };
  }
  const { votingDeadline } = await readSettings();
  if (votingDeadline && Date.now() >= new Date(votingDeadline).getTime())
    return { error: "Buka voting terlebih dahulu." };
  await writeSettings({ votingDeadline: value ? new Date(String(value)).toISOString() : null });
  revalidatePath("/");
  revalidatePath("/admin");
  return { success: true };
}

export async function setVotingDuration(formData: FormData) {
  if (!isAdminToken((await cookies()).get("admin")?.value)) return { error: "Unauthorized." };
  const amount = Number(formData.get("amount"));
  const unit = formData.get("unit");
  const multiplier =
    unit === "minutes" ? 60_000 : unit === "hours" ? 3_600_000 : unit === "days" ? 86_400_000 : 0;
  if (
    !multiplier ||
    !Number.isInteger(amount) ||
    amount < 1 ||
    amount * multiplier > 365 * 86_400_000
  )
    return { error: "Masukkan durasi yang valid (maksimal 365 hari)." };
  const { votingDeadline } = await readSettings();
  if (votingDeadline && Date.now() >= new Date(votingDeadline).getTime())
    return { error: "Buka voting terlebih dahulu." };
  await writeSettings({ votingDeadline: new Date(Date.now() + amount * multiplier).toISOString() });
  revalidatePath("/");
  revalidatePath("/admin");
  return { success: true };
}

export async function clearVotingDeadline() {
  if (!isAdminToken((await cookies()).get("admin")?.value)) return { error: "Unauthorized." };
  await writeSettings({ votingDeadline: null });
  revalidatePath("/");
  revalidatePath("/admin");
  return { success: true };
}

export async function setManualWinner(formData: FormData) {
  if (!isAdminToken((await cookies()).get("admin")?.value)) return { error: "Unauthorized." };
  const gender = formData.get("gender");
  const imageId = formData.get("imageId");
  if (gender !== "female" && gender !== "male") return { error: "Kategori tidak valid." };
  const settings = await readSettings();
  const winners = { ...settings.winners };
  if (imageId === "") delete winners[gender];
  else {
    const images = await loadImages();
    if (!images.some((image) => image.id === imageId && image.gender === gender))
      return { error: "Foto tidak ditemukan atau kategorinya tidak sesuai." };
    winners[gender] = String(imageId);
  }
  await writeSettings({ winners });
  revalidatePath("/");
  revalidatePath("/admin");
  return { success: true };
}

export async function deleteImage(imageId: string) {
  if (!isAdminToken((await cookies()).get("admin")?.value)) return { error: "Unauthorized." };
  if (typeof imageId !== "string" || !/^[a-f0-9-]{36}$/i.test(imageId)) return { error: "Foto tidak valid." };
  try {
    const images = await request<DbImage[]>(`/rest/v1/images?id=eq.${encodeURIComponent(imageId)}&select=id,file`);
    if (!images.length) return { error: "Foto tidak ditemukan." };
    const { url } = config();
    const prefix = `${url}/storage/v1/object/public/photos/`;
    const file = images[0].file;
    const key = file.startsWith(prefix) ? file.slice(prefix.length).split("/").map(decodeURIComponent).join("/") : "";
    await request(`/rest/v1/images?id=eq.${encodeURIComponent(imageId)}`, { method: "DELETE", headers: { Prefer: "return=minimal" } });
    let result = "deleted";
    try {
      if (!key) throw new Error("Invalid storage URL");
      await request("/storage/v1/object/photos", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ prefixes: [key] }) });
    } catch { result = "orphan"; }
    if (!result) return { error: "Foto tidak ditemukan." };
    if (result === "orphan") {
      revalidatePath("/");
      revalidatePath("/admin");
      return { success: true, warning: "Foto dihapus dari galeri, tetapi file gagal dihapus dari penyimpanan. Hapus file secara manual." };
    }
  } catch {
    return { error: "Foto gagal dihapus. Silakan coba lagi." };
  }
  revalidatePath("/");
  revalidatePath("/admin");
  return { success: true };
}

export async function getAdminData() {
  await connection();
  if (!isAdminToken((await cookies()).get("admin")?.value)) return null;
  const [images, settings] = await Promise.all([
    loadImages(),
    readSettings(),
  ]);
  return {
    images: images.sort((a, b) => b.votes - a.votes || a.createdAt.localeCompare(b.createdAt)),
    deadline: settings.votingDeadline,
    uploadClosed: isUploadClosed(settings),
    uploadDeadline: settings.uploadDeadline ?? null,
    winners: settings.winners ?? {},
    closed: !!settings.votingDeadline && Date.now() >= new Date(settings.votingDeadline).getTime(),
  };
}

export async function getVotingState() {
  await connection();
  const settings = await readSettings();
  const deadline = settings.votingDeadline;
  const visitorId = (await cookies()).get("voter")?.value;
  const votes = visitorId && /^[a-f0-9-]{36}$/i.test(visitorId)
    ? await rows<VoteRecord>("votes", `select=image_id,category&visitor_id=eq.${encodeURIComponent(visitorId)}&order=id.asc`)
    : [];
  const votedCategories = [...new Set(votes.map(vote => vote.category))];
  return {
    deadline,
    uploadClosed: isUploadClosed(settings),
    uploadDeadline: settings.uploadDeadline ?? null,
    closed: !!deadline && Date.now() >= new Date(deadline).getTime(),
    votedCategories,
    votedImageIds: votes.map((vote) => vote.image_id).filter((id): id is string => id !== null),
  };
}

export async function getWinners(): Promise<Record<Gender, ImageRecord | null>> {
  await connection();
  const none = { female: null, male: null };
  const settings = await readSettings();
  if (!settings.votingDeadline || Date.now() < new Date(settings.votingDeadline).getTime())
    return none;
  const images = await loadImages();
  const pick = (gender: Gender) =>
    images.find((image) => image.id === settings.winners?.[gender] && image.gender === gender) ?? null;
  return { female: pick("female"), male: pick("male") };
}

export async function uploadImage(formData: FormData) {
  const file = formData.get("image");
  if (!(file instanceof File) || file.size < 1 || file.size > maxSize)
    return { error: "Choose an image no larger than 20 MB." };
  const bytes = Buffer.from(await file.arrayBuffer());
  const mime = await identifyImage(bytes);
  if (!mime || mimeExtensions[mime] !== mimeExtensions[file.type])
    return { error: "Upload a valid JPG, PNG, or WEBP image." };
  const title = String(formData.get("title") || "")
    .trim()
    .slice(0, 80);
  if (!title) return { error: "Enter a name for your photo." };
  const gender = formData.get("gender");
  if (gender !== "female" && gender !== "male")
    return { error: "Pilih jenis kelamin: perempuan atau laki-laki." };
  const jar = await cookies();
  let visitorId = jar.get("uploader")?.value;
  if (!visitorId || !/^[a-f0-9-]{36}$/i.test(visitorId)) visitorId = randomUUID();
  const key = `${randomUUID()}.${mimeExtensions[mime]}`;
  try {
    if (isUploadClosed(await readSettings())) return { error: "Upload foto sudah ditutup." };
    const existing = await rows<DbUpload>("uploads", `select=id&visitor_id=eq.${encodeURIComponent(visitorId)}`);
    if (existing.length) return { error: "Anda sudah pernah mengunggah foto." };
    const { url } = config();
    await request(`/storage/v1/object/photos/${encodeURIComponent(key)}`, { method: "POST", headers: { "Content-Type": mime }, body: bytes });
    try {
      const registered = await request<string>("/rest/v1/rpc/register_upload", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ p_visitor_id: visitorId, p_file: `${url}/storage/v1/object/public/photos/${encodeURIComponent(key)}`, p_title: title, p_gender: gender }),
      });
      if (registered !== "success") {
        await request("/storage/v1/object/photos", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ prefixes: [key] }) }).catch(() => undefined);
        return { error: registered === "duplicate" ? "Anda sudah pernah mengunggah foto." : registered === "closed" ? "Upload foto sudah ditutup." : `Upload belum terdaftar (status: ${String(registered).slice(0, 80)}). Periksa RPC register_upload di Supabase.` };
      }
    } catch (error) {
      await request("/storage/v1/object/photos", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ prefixes: [key] }) }).catch(() => undefined);
      throw error;
    }
  } catch (error) {
    if (error instanceof Error && error.message.includes("already_uploaded"))
      return { error: "Anda sudah pernah mengunggah foto." };
    console.error("Upload failed:", error);
    return { error: "Upload gagal. Periksa konfigurasi Supabase, migrasi upload, dan Storage bucket `photos`." };
  }
  jar.set("uploader", visitorId, {
    httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", maxAge: 60 * 60 * 24 * 365,
  });
  revalidatePath("/");
  return { success: true };
}

export async function castVote(formData: FormData) {
  const imageId = String(formData.get("imageId") || "");
  if (!/^[a-f0-9-]{36}$/i.test(imageId)) return { error: "Invalid image." };
  const jar = await cookies();
  let visitorId = jar.get("voter")?.value;
  if (!visitorId || !/^[a-f0-9-]{36}$/i.test(visitorId)) visitorId = randomUUID();
  // The RPC locks site_settings and inserts the vote in one database transaction.
  const result = await request<string>("/rest/v1/rpc/cast_vote", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ p_visitor_id: visitorId, p_image_id: imageId }),
  });
  if (result === "missing") return { error: "Image not found." };
  if (result === "voted")
    return { error: "Anda sudah memberikan vote untuk kategori ini. Terima kasih!" };
  if (result === "closed") return { error: "Voting is closed." };
  if (result !== "success") return { error: "Vote failed. Try again." };
  jar.set("voter", visitorId, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
  });
  revalidatePath("/");
  revalidatePath("/admin");
  return { success: true };
}

export async function getImages(): Promise<ImageRecord[]> {
  await connection();
  return loadImages();
}
